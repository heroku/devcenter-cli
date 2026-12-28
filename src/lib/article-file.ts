import MarkdownIt from 'markdown-it'
import anchor from 'markdown-it-anchor'
import {readFileSync} from 'node:fs'
import {type DefaultTreeAdapterMap, parse} from 'parse5'
import {parse as parseYaml} from 'yaml'

import {splitMetadataBody} from './article-split.js'

export type ArticleMetadata = {
  id: number | string
  title: string
}

// Raw HTML is rendered, as it is on Dev Center, so articles that mix Markdown and HTML preview the way they
// are published. The Platform API Reference, for one, writes its resource headings as `<h2>`.
const md = new MarkdownIt({html: true, linkify: true, typographer: true})
md.use(anchor, {permalink: false})

export type TocEntry = {id: string; text: string}

type Node = DefaultTreeAdapterMap['node']
type Element = DefaultTreeAdapterMap['element']
type Template = DefaultTreeAdapterMap['template']
type TextNode = DefaultTreeAdapterMap['textNode']

const isElement = (node: Node): node is Element => 'tagName' in node

const isTemplate = (node: Node): node is Template => node.nodeName === 'template'

const attribute = (element: Element, name: string): string | undefined => element.attrs.find(a => a.name === name)?.value

/**
 * Every node under `root`, in document order (a `<template>`'s content included). It uses an explicit stack
 * rather than recursion so that deeply nested markup cannot overflow the call stack.
 * @yields each node, starting with `root` itself.
 */
function * descendants(root: Node): Generator<Node> {
  const stack: Node[] = [root]
  for (let node = stack.pop(); node; node = stack.pop()) {
    yield node
    const children: Node[] = 'childNodes' in node ? [...node.childNodes] : []
    if (isTemplate(node)) children.push(node.content)
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i])
  }
}

const textOf = (root: Node): string => {
  let text = ''
  for (const node of descendants(root)) {
    if (node.nodeName === '#text') text += (node as TextNode).value
  }

  return text
}

/**
 * The rule markdown-it-anchor applies to Markdown headings, so both kinds of heading get ids alike.
 * Text that cannot be encoded (a lone surrogate) gives no slug, so such a heading simply gets no id.
 */
function slugify(text: string): string {
  try {
    return encodeURIComponent(text.trim().toLowerCase().replaceAll(/\s+/g, '-'))
  } catch {
    return ''
  }
}

/**
 * Lists every `<h2>` in the rendered page, in document order, with its id and visible text.
 *
 * Markdown headings already carry an id from markdown-it-anchor. A heading written in raw HTML usually has
 * none, so it gets one derived from its text (unique among the ids in the page, with the `-1`, `-2` suffixes
 * markdown-it-anchor uses) and the returned HTML is updated to match, so the table of contents can link to it.
 * A heading that already has an `id` attribute keeps it.
 */
function indexHeadings(html: string): {html: string; toc: TocEntry[]} {
  const document = parse(html, {sourceCodeLocationInfo: true})
  const usedIds = new Set<string>()
  const headings: Element[] = []
  for (const node of descendants(document)) {
    if (!isElement(node)) continue
    const id = attribute(node, 'id')
    if (id !== undefined) usedIds.add(id)
    if (node.tagName === 'h2') headings.push(node)
  }

  const toc: TocEntry[] = []
  const insertions: Array<{at: number; id: string}> = []
  for (const heading of headings) {
    const text = textOf(heading)
    let id = attribute(heading, 'id') ?? ''
    const start = heading.sourceCodeLocation?.startTag?.startOffset
    const slug = slugify(text)
    if (attribute(heading, 'id') === undefined && slug !== '' && start !== undefined) {
      id = slug
      for (let n = 1; usedIds.has(id); n++) id = `${slug}-${n}`
      usedIds.add(id)
      insertions.push({at: start + '<h2'.length, id})
    }

    toc.push({id, text})
  }

  let out = ''
  let copiedTo = 0
  // Source order, not document order: the parser can move a heading (for instance out of a table).
  for (const {at, id} of insertions.sort((a, b) => a.at - b.at)) {
    out += `${html.slice(copiedTo, at)} id="${id}"`
    copiedTo = at
  }

  return {html: out + html.slice(copiedTo), toc}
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
    try {
      this.html = md.render(this.content)
    } catch (error) {
      this.parsingError = error instanceof Error ? error.message : String(error)
      this.html = ''
    }

    if (this.html) {
      const {html, toc} = indexHeadings(this.html)
      this.html = html
      this.toc = toc
    } else {
      this.toc = []
    }
  }

  static read(srcPath: string): ArticleFile {
    const src = readFileSync(srcPath, 'utf8')
    const {body, yamlText} = splitMetadataBody(src)
    const metadata = parseYaml(yamlText) as ArticleMetadata
    return new ArticleFile({content: body, metadata})
  }
}
