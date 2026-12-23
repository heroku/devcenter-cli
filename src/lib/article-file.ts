import MarkdownIt from 'markdown-it'
import anchor from 'markdown-it-anchor'
import {readFileSync} from 'node:fs'
import {parse as parseYaml} from 'yaml'

import {splitMetadataBody} from './article-split.js'

export type ArticleMetadata = {
  id: number | string
  title: string
}

const md = new MarkdownIt({html: false, linkify: true, typographer: true})
md.use(anchor, {permalink: false})

type Token = ReturnType<typeof md.parse>[number]

export type TocEntry = {id: string; text: string}

/**
 * The text a browser shows for a heading's inline content, taken from markdown-it's tokens
 * rather than from re-parsing the rendered HTML. It mirrors what the renderer emits: text and
 * code spans contribute their content, soft and hard breaks contribute a newline, and images
 * contribute nothing (their alt text only ends up in an attribute). Raw HTML is disabled above,
 * so there are no HTML tokens to account for.
 */
function inlineText(inline: Token | undefined): string {
  let text = ''
  for (const child of inline?.children ?? []) {
    switch (child.type) {
      case 'code_inline':
      case 'text':
      case 'text_special': {
        text += child.content
        break
      }

      case 'hardbreak':
      case 'softbreak': {
        text += '\n'
        break
      }

      // Opening and closing tags and images carry no visible text.
      default: {
        break
      }
    }
  }

  return text
}

/** One entry per `<h2>` (at any nesting depth, in document order), with the `id` markdown-it-anchor assigned. */
function buildToc(tokens: Token[]): TocEntry[] {
  const toc: TocEntry[] = []
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'heading_open' && token.tag === 'h2') {
      toc.push({id: token.attrGet('id') ?? '', text: inlineText(tokens[index + 1])})
    }
  }

  return toc
}

export class ArticleFile {
  content: string
  html: string
  metadata: ArticleMetadata
  parsingError?: string
  toc: TocEntry[]

  constructor(opts: {content?: string; metadata?: Partial<ArticleMetadata>;}) {
    this.metadata = opts.metadata as ArticleMetadata
    this.content = opts.content ?? ''
    let tokens: Token[] = []
    try {
      // Same as md.render(), but keeping the tokens so the table of contents doesn't need the HTML re-parsed.
      const env = {}
      tokens = md.parse(this.content, env)
      this.html = md.renderer.render(tokens, md.options, env)
    } catch (error) {
      this.parsingError = error instanceof Error ? error.message : String(error)
      this.html = ''
    }

    this.toc = this.html ? buildToc(tokens) : []
  }

  static read(srcPath: string): ArticleFile {
    const src = readFileSync(srcPath, 'utf8')
    const {body, yamlText} = splitMetadataBody(src)
    const metadata = parseYaml(yamlText) as ArticleMetadata
    return new ArticleFile({content: body, metadata})
  }
}
