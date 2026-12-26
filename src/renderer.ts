import fs from 'fs'
import path from 'path'
import { Context, Logger } from 'koishi'
import { TopicInfo, SearchResult } from './types'
import { Config } from './config'
import { stripHtml, summarizeHtml, extractImage, cleanContent, injectCookies } from './utils'

// 资源随插件发布并直接嵌入截图文档，避免依赖页面地址或在线字体。
const resources = path.resolve(__dirname, '../res')
const styles = fs.readFileSync(path.join(resources, 'cards.css'), 'utf8')
const nightfall = fs.readFileSync(path.join(resources, 'nightfall.svg')).toString('base64')
const jackets = [
    ['hearth', /暖炉|圣诞|雪|冬|寒霜|冰封|\b(snow|winter|christmas)\b/i],
    ['luna', /夜|月|星|梦|魔法|城堡|\b(moon|night|dream|stars?)\b/i],
    ['tide', /海|远航|帆|岛|潮|灯塔|\b(sea|ocean|sail|island)\b/i],
    ['ember', /旅|列车|铁道|车站|日落|黄昏|远方|\b(train|journey|sunset)\b/i],
] as const
const jacketStyles = jackets.map(([name]) => {
    const svg = fs.readFileSync(path.join(resources, 'covers', `${name}.svg`)).toString('base64')
    return `.bookplate.${name} { background-image: url("data:image/svg+xml;base64,${svg}"); }`
}).join('\n')
const logoPath = path.join(resources, 'fimtale.svg')
const logo = fs.existsSync(logoPath) ? `data:image/svg+xml;base64,${fs.readFileSync(logoPath).toString('base64')}` : ''
const brand = `<span class="brand">${logo ? `<img src="${logo}" alt="">` : ''}FimTale</span>`

const paths = {
    views: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    comments: 'M21 11.5a8.5 8.5 0 0 1-9 8.5 10 10 0 0 1-4-.8L3 21l1.4-5A8.5 8.5 0 0 1 3 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5ZM8 11.5h.1m3.9 0h.1m3.9 0h.1',
    likes: 'M12 21 3.7 13C-2 6.5 6-1 12 6.3 18-1 26 6.5 20.3 13Z',
    followers: 'M5.5 21V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v16L12 17Z',
    praise: 'm12 2 3.1 6.5 7.1 1-5.1 5 .9 7.1-6-3.4-6 3.4.9-7.1-5.1-5 7.1-1Z',
    words: 'M4 5h16M4 10h16M4 15h16M4 20h10',
    image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 17l5-5 3 3 5-6 5 6M9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
    pen: 'M3 21 14 10M5 19l1-8 9-8h6v6l-8 8Z',
    chapter: 'M12 6C9 4 6 4 2 4v14c4 0 7 0 10 2 3-2 6-2 10-2V4c-4 0-7 0-10 2Zm0 0v14',
    star: 'M12 1Q13 11 22 12Q13 13 12 23Q11 13 2 12Q11 11 12 1Z',
}

function icon(name: keyof typeof paths) {
    return `<svg class="icon ${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`
}

// 只有经过处理的正文和简介保留富文本，标题、标签等始终按纯文本排版。
function text(value: string | number) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// 优先匹配故事意象，其余书名按全文稳定选景，章节和检索沿用同一书衣。
function jacketFor(title: string) {
    const match = jackets.find(([, pattern]) => pattern.test(title))
    if (match) return match[0]
    let seed = 0
    for (const c of title) seed = (Math.imul(31, seed) + c.codePointAt(0)) >>> 0
    return jackets[seed % jackets.length][0]
}

// 双语书名优先用中文题签，按大致字宽初排，再用浏览器实测是否放得下。
function inscription(title: string) {
    const primary = title.match(/^([\p{Script=Han}·]{2,12})(?:\s*[A-Z][a-z]|[（(]|——)/u)?.[1]
    const label = primary || title
    const width = Array.from(label).reduce((n, c) => n + (c.charCodeAt(0) < 128 ? .58 : 1), 0)
    const size = width <= 5 ? 'short' : width <= 12 ? 'medium' : 'long'
    const lines = width > 6 && label.match(/^([\p{Script=Han}]{3,6})(的[\p{Script=Han}]{2,5})$/u)
    const lettering = lines ? `${text(lines[1])}<br>${text(lines[2])}` : text(label)
    return `<div class="inscription ${size}">${lettering}</div>`
}

function book(title: string, author: string, cover?: string) {
    const name = (title || '无题').trim().replace(/^《(.+)》$/, '$1')
    return `<div class="book">
        ${cover ? `<img class="cover" src="${text(cover)}" alt="">` : ''}
        <div class="bookplate ${jacketFor(name)}" aria-hidden="true">
            <svg class="fillet" viewBox="0 0 400 580" preserveAspectRatio="none">
                <path fill="none" stroke="currentColor" stroke-width="1.6" d="M176 23H59a24 24 0 0 1-24 24v486a24 24 0 0 1 24 24h296a24 24 0 0 1 24-24V47a24 24 0 0 1-24-24H238"/>
                <path fill="currentColor" d="M207 8q2 13 14 15-12 2-14 15-2-13-14-15 12-2 14-15Zm-22 11 4 4-4 4-4-4Zm44 0 4 4-4 4-4-4Z"/>
            </svg>
            <div class="lettering">
                ${inscription(name)}
                <svg class="book-mark" viewBox="0 0 90 54" fill="currentColor">
                    <path d="M45 0q2 14 13 16-11 2-13 16-2-14-13-16Q43 14 45 0Zm-23 8 2 5 5 2-5 2-2 5-2-5-5-2 5-2Zm46 0 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"/>
                    <path d="M45 47Q28 28 10 32v-9q22-1 35 20 13-21 35-20v9q-18-4-35 15Zm0 7Q20 41 0 46l4-10q20-4 41 15 21-19 41-15l4 10q-20-5-45 8Z"/>
                </svg>
                ${author ? `<div class="credit">${text(author)}</div>` : ''}
            </div>
        </div>
    </div>`
}

// 中西文相接处留四分之一字宽，短主副标题优先在冒号后换行。
function heading(title: string) {
    const spaced = (title || '无题').replace(/\p{Script=Han}(?=[A-Za-z])|[A-Za-z](?=\p{Script=Han})/gu, '$&\u2005')
    const parts = spaced.match(/^([^：]{2,10}：)([^：]{2,10})$/u)
    if (!parts) return text(spaced)
    return `<span>${text(parts[1])}</span><wbr><span>${text(parts[2])}</span>`
}

function folio(id: string | number) {
    return `<span class="folio"><b>#</b>${text(id)}</span>`
}

function byline(name: string, avatar?: string, status?: string, date?: string) {
    return `<div class="byline">
        ${avatar ? `<img src="${text(avatar)}" alt="">` : ''}${icon('pen')}
        <span class="author-name">${text(name)}</span>
        ${status ? `<span class="status">${text(status)}</span>` : ''}
        ${date ? `<time>${text(date)}</time>` : ''}
    </div>`
}

function tags(labels: string[], status?: string) {
    const unique = [...new Set(labels.filter(t => t && t !== status))]
    if (!unique.length) return ''
    return `<div class="tags">${unique.slice(0, 10).map(t =>
        `<span class="tag${['图', '转', '长', 'T'].includes(t) ? ' highlight' : ''}">${text(t)}</span>`
    ).join('')}</div>`
}

const numberFormat = new Intl.NumberFormat('en-US')

function stat(name: keyof typeof paths, value: string | number = 0) {
    const count = /^\d+$/.test(String(value)) ? numberFormat.format(Number(value)) : text(value)
    const unit = name === 'image' ? ' P' : name === 'words' ? ' 字' : ''
    return `<span class="stat">${icon(name)}${count}${unit && !/[P字]$/i.test(count) ? unit : ''}</span>`
}

function isAlbum(labels: string[]) {
    return labels.some(t => ['图', '漫画', '画册', '图楼', '漫画或画册'].includes(t))
}

function imageSources(content: string) {
    return Array.from((content || '').matchAll(/<img[^>]+src\s*=\s*["']([^"']+)["']/gi), match => match[1])
}

function searchItem(item: SearchResult) {
    const { title, cover, author, authorAvatar, status, stats, updateTime } = item
    const album = isAlbum(item.tags) || /P$/i.test(stats.words)
    return `<article class="result">
        ${book(title, author, cover)}
        <div class="result-info">
            <div class="result-heading"><h2 class="title">${heading(title)}</h2>${folio(item.id)}</div>
            ${byline(author, authorAvatar, status, updateTime)}
            ${tags(item.tags, status)}
            <div class="stats">
                ${stat('views', stats.views)}${stat('comments', stats.comments)}
                ${stat('praise', stats.likes)}${stat('followers', stats.followers)}
                ${stat(album ? 'image' : 'words', stats.words)}
            </div>
        </div>
    </article>`
}

export function createRenderer(ctx: Context, config: Config, logger: Logger, debugLog: (...args: any[]) => void) {
    const httpClient = config.proxy ? ctx.http.extend({ proxyAgent: config.proxy } as any) : ctx.http

    const fetchImageAsBase64 = async (url: string | undefined): Promise<string | undefined> => {
        if (!url) return undefined
        try {
            debugLog(`[Renderer] Inlining image: ${url}`)
            const response = await httpClient.get(url, { responseType: 'arraybuffer' })
            const buffer = Buffer.from(response)
            let mime = 'image/jpeg'
            if (url.toLowerCase().endsWith('.png')) mime = 'image/png'
            else if (url.toLowerCase().endsWith('.gif')) mime = 'image/gif'
            else if (url.toLowerCase().endsWith('.webp')) mime = 'image/webp'
            return `data:${mime};base64,${buffer.toString('base64')}`
        } catch (e) {
            debugLog(`[Renderer] Failed to inline image ${url}: ${e.message}`)
            return url
        }
    }

    const screenshotCard = async (markup: string, withCookies = false) => {
        const page = await ctx.puppeteer.page()
        try {
            if (withCookies) await injectCookies(page, config.cookies)
            await page.setViewport({ width: 660, height: 1100, deviceScaleFactor: 3 })
            await page.setContent(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>
                :root { --nightfall: url("data:image/svg+xml;base64,${nightfall}"); }
                ${styles}
                ${jacketStyles}
            </style></head><body>${markup}</body></html>`)

            await page.evaluate(async () => {
                await document.fonts.ready
                // setContent 已等待 load；解码失败的图片也使用无图版式。
                for (const image of Array.from(document.images)) {
                    if (!image.naturalWidth) image.remove()
                }
                const card = document.querySelector<HTMLElement>('.overlay')
                if (card) {
                    const cover = card.querySelector<HTMLImageElement>('.cover')
                    if (!cover) {
                        card.classList.replace('overlay', 'split')
                    } else if (cover.naturalWidth <= cover.naturalHeight) {
                        // 竖图最多让出下方三成给题字，长简介向下扩展而不遮挡插画。
                        card.style.setProperty('--overlap', `${Math.floor(cover.clientHeight * .3)}px`)
                    }
                }
                const title = document.querySelector('.split h1')
                if (title && title.scrollHeight > title.clientHeight + 1) title.classList.add('extended')
                // 印不下的题签改用书徽，过长的署名只留在右侧作者栏。
                const labels = Array.from(document.querySelectorAll('.inscription, .credit'))
                const clipped = labels.filter(el => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
                for (const label of clipped) label.remove()
                // 实际字体和位数决定能否放下，超宽的行统一改为两排。
                const rows = Array.from(document.querySelectorAll('.stats'))
                const crowded = rows.filter(row => row.scrollWidth > row.clientWidth)
                for (const row of crowded) row.classList.add('stacked')
            })
            const card = await page.$('.card')
            return await card.screenshot({ type: 'jpeg', quality: 100 })
        } finally {
            await page.close()
        }
    }

    const renderCard = async (info: TopicInfo, parent?: TopicInfo) => {
        debugLog(`Rendering Card for ID: ${info.ID}`)
        const chapter = info.IsChapter || (!!parent && parent.ID !== info.ID)
        const work = chapter && parent ? parent : info
        const title = work.Title || info.Title || '无题'
        const subtitle = chapter && info.Title !== title ? info.Title : ''
        const { Type, Rating, Status, OtherTags } = work.Tags || info.Tags || {}
        const labels = [Type, Rating !== 'E' ? Rating : '', ...(OtherTags || [])]
        const album = isAlbum(labels)
        const pictures = album ? imageSources(info.Content) : []
        const coverUrl = info.Background || pictures[0] || extractImage(info.Content) || parent?.Background || extractImage(parent?.Content)
        // 不把封面再次裁成缩略图；原始图数与去重后的预览数分开计算。
        const previews = [...new Set(pictures)].filter(url => url !== coverUrl).slice(0, 2)
        const [cover, avatar, thumbnails] = await Promise.all([
            fetchImageAsBase64(coverUrl),
            fetchImageAsBase64(info.UserAvatar),
            Promise.all(previews.map(fetchImageAsBase64)),
        ])

        let summary = summarizeHtml(info.Intro) || summarizeHtml(info.Content)
        if (stripHtml(summary).length < 10 && parent && chapter) {
            summary = summarizeHtml(parent.Intro) || summarizeHtml(parent.Content) || summary
        }
        // 章节预览保留全书统计；阅读和评论仍对应当前章节。
        const total = (key: 'Upvotes' | 'Followers' | 'HighPraise' | 'WordCount') =>
            Math.max(info[key] || 0, parent?.[key] || 0)
        const count = total('WordCount') || pictures.length
        const description = stripHtml(summary) ? summary : (pictures.length ? '' : '暂无简介')
        const excerpt = `<div class="summary">${description}</div>`
        const content = pictures.length ? `<figure class="album">
            <div class="prints">${thumbnails.map(src => `<img src="${text(src)}" alt="">`).join('')}</div>
            ${excerpt}
            <figcaption>${icon('image')}本章 ${pictures.length} 幅${count > pictures.length ? ` · 全作 ${numberFormat.format(count)} 幅` : ''}</figcaption>
        </figure>` : excerpt
        const style = config.cardStyle === 'overlay' && cover ? 'overlay' : 'split'
        return screenshotCard(`<article class="card ${style}">
            ${book(title, info.UserName, cover)}
            <header class="masthead">${brand}<span class="rule">${icon('star')}</span>${folio(info.ID)}</header>
            <div class="panel">
                <section class="details">
                    <h1 class="title">${heading(title)}</h1>
                    ${subtitle ? `<div class="chapter">${icon('chapter')}<span>${text(subtitle)}</span></div>` : ''}
                    ${byline(info.UserName, avatar, Status)}
                    ${tags(labels, Status)}
                    ${content}
                </section>
                <footer class="stats">
                    ${stat('views', info.Views || 0)}${stat('comments', info.Comments || 0)}
                    ${stat('likes', total('Upvotes'))}${stat('followers', total('Followers'))}
                    ${stat('praise', total('HighPraise'))}${stat(album ? 'image' : 'words', count)}
                </footer>
            </div>
        </article>`, true)
    }

    const renderSearchResults = async (keyword: string, results: SearchResult[]) => {
        debugLog(`Rendering search results: ${results.length} items`)
        const items = await Promise.all(results.map(async result => {
            const [cover, authorAvatar] = await Promise.all([
                fetchImageAsBase64(result.cover), fetchImageAsBase64(result.authorAvatar),
            ])
            return searchItem({ ...result, cover, authorAvatar })
        }))
        return screenshotCard(`<main class="card catalog">
            <header class="catalog-header">
                <div class="catalog-label">${brand}<span>作品检索</span></div>
                <div class="query"><h1 class="title">${text(keyword)}</h1><span>${items.length} 条结果</span></div>
            </header>
            ${items.join('')}
        </main>`)
    }

    const renderReadPages = async (info: TopicInfo) => {
        debugLog(`Rendering read pages for ${info.ID} (${info.Title})`)
        const album = isAlbum([info.Tags?.Type, ...(info.Tags?.OtherTags || [])])
        let rawContent = info.Content || ''
        const extraImages = album ? imageSources(rawContent) : []
        if (album) {
            // 去除画册的所有图片，剩余部分当作纯文本渲染
            rawContent = rawContent.replace(/<img[^>]*>/gi, '')
            rawContent = rawContent.replace(/<figure[^>]*>[\s\S]*?<\/figure>/gi, '')
        }

        const content = cleanContent(rawContent)

        const headerHeight = 40
        const footerHeight = 30
        const paddingX = 25
        const paddingY = 20
        const lineHeightRatio = 1.6
        const contentWidth = config.deviceWidth - (paddingX * 2)
        const columnGap = 40
        const maxContentHeight = config.deviceHeight - headerHeight - footerHeight
        const lineHeightPx = config.fontSize * lineHeightRatio
        const linesPerPage = Math.floor((maxContentHeight - (paddingY * 2)) / lineHeightPx)
        const optimalContentHeight = (linesPerPage * lineHeightPx) + (paddingY * 2)
        const marginTop = Math.floor((maxContentHeight - optimalContentHeight) / 2) + headerHeight

        const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>
            ${styles}
            .reader { --gutter: ${paddingX}px; }
            .running-head { height: ${headerHeight}px; }
            .pagination { height: ${footerHeight}px; }
            #viewport { top: ${marginTop}px; height: ${optimalContentHeight}px; }
            #content-scroller {
                column-width: ${contentWidth}px;
                column-gap: ${columnGap}px;
                padding: ${paddingY}px 0;
                font-size: ${config.fontSize}px;
                line-height: ${lineHeightRatio};
            }
        </style></head><body class="reader">
            <header class="running-head">
                <span class="ribbon">${icon('star')}</span>
                <span class="header-title">${text(info.Title)}</span>
                <span class="header-author">${text(info.UserName)}</span>
            </header>
            <main id="viewport"><div id="content-scroller">${content}</div></main>
            <footer class="pagination">
                <span id="page-indicator"></span>
                <span class="track"><span id="progress"></span></span>
                <span id="percent"></span>
            </footer>
        </body></html>`

        const page = await ctx.puppeteer.page()
        try {
            await injectCookies(page, config.cookies)
            await page.setViewport({ width: config.deviceWidth, height: config.deviceHeight, deviceScaleFactor: 3 })
            await page.setContent(html)

            await page.evaluate(async () => {
                await document.fonts.ready;
                await new Promise((resolve) => {
                    const imgs = Array.from(document.images);
                    if (!imgs.length) return resolve(true);
                    let loaded = 0;
                    imgs.forEach(img => {
                        if (img.complete) { loaded++; if (loaded === imgs.length) resolve(true); }
                        else { img.onload = img.onerror = () => { loaded++; if (loaded === imgs.length) resolve(true); }; }
                    });
                    setTimeout(resolve, 3000);
                });
            });

            const scrollWidth = await page.$eval('#content-scroller', el => el.scrollWidth)
            const step = contentWidth + columnGap
            const totalPages = Math.floor((scrollWidth + columnGap - 10) / step) + 1
            const finalPages = Math.max(1, totalPages)
            const imgs: Buffer[] = []

            // 如果提取完图片后，只剩下了空白或无意义标签，就不渲染这第一页空气
            const strippedText = stripHtml(content)
            if (!album || strippedText.length > 5) {
                for (let i = 0; i < finalPages; i++) {
                    await page.evaluate((idx, stepPx, curr, total) => {
                        const offset = -(idx * stepPx)
                        document.getElementById('content-scroller').style.transform = `translateX(${offset}px)`
                        const percent = `${Math.round(curr / total * 100)}%`
                        document.getElementById('page-indicator').textContent = `${curr} / ${total}`
                        document.getElementById('progress').style.width = percent
                        document.getElementById('percent').textContent = percent
                    }, i, step, i + 1, finalPages)
                    imgs.push(await page.screenshot({ type: 'jpeg', quality: 100 }) as Buffer)
                }
            }

            return { pages: imgs, extraImages }
        } catch (e) {
            logger.error('Error rendering read pages:', e)
            throw e
        } finally {
            await page.close()
        }
    }

    return { renderCard, renderSearchResults, renderReadPages }
}
