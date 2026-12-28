import {readFileSync} from 'node:fs'
import {type DefaultTreeAdapterMap, parse} from 'parse5'
import {describe, expect, it} from 'vitest'

import {ArticleFile} from '../../src/lib/article-file.js'
import {renderPreviewPage} from '../../src/lib/preview-templates.js'

type Recorded = {markdown: string; parsingError?: string; toc: Array<{id: string; text: string}>}

const load = (name: string): Recorded[] => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'))

// Recorded from the previous implementation, which rendered the markdown with raw HTML escaped, re-parsed the
// result with cheerio and read the text and id of every <h2>. These documents render the same either way, so the
// table of contents must still come out exactly as it did (including the awkward cases: images, soft and hard
// breaks, entities, nesting, duplicates).
const recorded = load('article-toc.json')

// Documents that contain raw HTML, which is now rendered instead of shown as text. Text and explicit ids were
// recorded by running the previous cheerio logic over that rendering; an id for a heading that has none follows
// the rule documented in article-file.ts (the slug markdown-it-anchor would give, made unique within the page).
const recordedHtml = load('article-toc-html.json')

type Node = DefaultTreeAdapterMap['node']

/** The id of every h2 in the page (empty when it has none), read from the parsed page rather than matched as text. */
function headingIds(html: string): string[] {
  const ids: string[] = []
  const visit = (node: Node) => {
    if ('tagName' in node && node.tagName === 'h2') ids.push(node.attrs.find(a => a.name === 'id')?.value ?? '')
    if ('childNodes' in node) for (const child of node.childNodes) visit(child)
    if ('content' in node) visit(node.content)
  }

  visit(parse(html))
  return ids
}

const article = (content: string) => new ArticleFile({content, metadata: {id: 1, title: 'T'}})
const tocOf = (content: string) => article(content).toc

// The shape of the Platform API Reference: Markdown for the overview and sub-sections, raw HTML for each resource
// heading and inside tables. The ids are the ones Dev Center gives those headings.
const API_REFERENCE_SHAPE = [
  '## Overview',
  '',
  'The platform API empowers developers. Responses include an `ETag` header.',
  '',
  '### Authentication',
  '',
  'OAuth should be used.',
  '',
  '<h2>Account</h2>',
  '',
  'Stability: [production](https://example.com/production)',
  '',
  '### Attributes',
  '',
  '| Name | Type | Description |',
  '| ------- | ------- | ------- |',
  '| **name** | *string* | pattern: <code>^&#91;a-z]$</code><br/> **default:** `true` |',
  '',
  '<h2>Account Delinquency</h2>',
  '',
  '<h2>Add-on</h2>',
  '',
  '### Add-on Info',
  '',
  '<h2>Private Spaces VPN</h2>',
  '',
].join('\n')

describe('ArticleFile table of contents', () => {
  it('lists every h2 in document order, with the id markdown-it-anchor assigned', () => {
    expect(tocOf('# Title\n\n## First\n\ntext\n\n### Sub\n\n## Second\n')).toEqual([
      {id: 'first', text: 'First'},
      {id: 'second', text: 'Second'},
    ])
  })

  it('includes h2s nested inside other blocks', () => {
    expect(tocOf('> ## Quoted\n\n- ## Listed\n')).toEqual([
      {id: 'quoted', text: 'Quoted'},
      {id: 'listed', text: 'Listed'},
    ])
  })

  it('gives repeated headings unique ids', () => {
    expect(tocOf('## Same\n\n## Same\n\n## Same\n').map(e => e.id)).toEqual(['same', 'same-1', 'same-2'])
  })

  it('uses the visible text: code spans and link text count, image alt text does not, entities are decoded', () => {
    expect(tocOf('## A `<b>` [link](http://x.com) ![alt text](i.png) &amp; &copy; end\n')).toEqual([
      {id: 'a-%3Cb%3E-link-%26-%C2%A9-end', text: 'A <b> link  & © end'},
    ])
  })

  it('treats soft and hard breaks in a multi-line heading as newlines in the text (the id ignores them)', () => {
    expect(tocOf('one\ntwo  \nthree\n---\n')).toEqual([{id: 'onetwothree', text: 'one\ntwo\nthree'}])
  })

  it('returns no entries when there are no h2s, no content, or the markdown could not be parsed', () => {
    expect(tocOf('# only h1\n\n### only h3\n')).toEqual([])
    expect(tocOf('')).toEqual([])
    const broken = article('## lone surrogate \uD800')
    expect(broken.parsingError).toBeDefined()
    expect(broken.toc).toEqual([])
  })

  describe('articles that mix Markdown and raw HTML', () => {
    it('lists headings written in HTML along with the Markdown ones, in document order, each with an id', () => {
      expect(tocOf(API_REFERENCE_SHAPE)).toEqual([
        {id: 'overview', text: 'Overview'},
        {id: 'account', text: 'Account'},
        {id: 'account-delinquency', text: 'Account Delinquency'},
        {id: 'add-on', text: 'Add-on'},
        {id: 'private-spaces-vpn', text: 'Private Spaces VPN'},
      ])
    })

    it('renders the HTML instead of showing it as text, and gives the HTML headings the ids the table links to', () => {
      const {html} = article(API_REFERENCE_SHAPE)
      expect(html).toContain('<h2 id="account">Account</h2>')
      expect(html).toContain('<h2 id="private-spaces-vpn">Private Spaces VPN</h2>')
      expect(html).toContain('<code>^[a-z]$</code><br/>')
      expect(html).not.toContain('&lt;h2&gt;')
      expect(html).not.toContain('&lt;code&gt;')
    })

    it('gives every link in the previewed table of contents a heading to land on', () => {
      const {html} = renderPreviewPage(article(API_REFERENCE_SHAPE), 'api-reference')
      const tocBlock = /<div id="table-of-contents">.*?<\/div>/s.exec(html)?.[0] ?? ''
      const hrefs = [...tocBlock.matchAll(/<a href="#([^"]*)">/g)].map(m => m[1])
      expect(hrefs).toHaveLength(5)
      for (const href of hrefs) expect(html).toContain(`id="${href}"`)
    })

    it('keeps an id that an HTML heading already has, and leaves the rest of its tag alone', () => {
      const a = article('<h2 id="custom" class="wide">Custom</h2>\n')
      expect(a.toc).toEqual([{id: 'custom', text: 'Custom'}])
      expect(a.html).toContain('<h2 id="custom" class="wide">Custom</h2>')
    })

    it('makes generated ids unique within the page, whatever else already uses the id', () => {
      expect(tocOf('<h2>Same</h2>\n\n<h2>Same</h2>\n\n<h2>Same</h2>\n').map(e => e.id)).toEqual(['same', 'same-1', 'same-2'])
      expect(tocOf('## Same\n\n<h2>Same</h2>\n').map(e => e.id)).toEqual(['same', 'same-1'])
      expect(tocOf('<h2>Same</h2>\n\n## Same\n').map(e => e.id)).toEqual(['same-1', 'same'])
      expect(tocOf('<div id="same"></div>\n\n<h2>Same</h2>\n').map(e => e.id)).toEqual(['same-1'])
    })

    it('reads the visible text of a heading that has other tags and entities inside it', () => {
      expect(tocOf('<h2>Add <code>x</code> &amp; <em>more</em><br>text</h2>\n')).toEqual([
        {id: 'add-x-%26-moretext', text: 'Add x & moretext'},
      ])
    })

    it('finds headings inside other HTML, however the parser has to repair it', () => {
      const source = '<div>\n<h2>In a div</h2>\n</div>\n\n<table><tr><td><h2>In a table</h2></td></tr></table>\n\n<p><h2>After a paragraph</h2>\n'
      expect(tocOf(source).map(e => e.text)).toEqual(['In a div', 'In a table', 'After a paragraph'])
    })

    it('does not list what the browser would not show as a heading', () => {
      const source = [
        '<!-- <h2>In a comment</h2> -->',
        '',
        '```html',
        '<h2>In a code block</h2>',
        '```',
        '',
        '<script><h2>In a script</h2></script>',
        '',
        '<textarea><h2>In a textarea</h2></textarea>',
        '',
        '<h2>Shown</h2>',
        '',
      ].join('\n')
      expect(tocOf(source)).toEqual([{id: 'shown', text: 'Shown'}])
    })

    it('gives no id to a heading with no text, or text that cannot be turned into one, rather than failing', () => {
      expect(tocOf('<h2> </h2>\n')).toEqual([{id: '', text: ' '}])
      expect(tocOf('<h2>lone \uD800 surrogate</h2>\n')).toEqual([{id: '', text: 'lone \uD800 surrogate'}])
    })

    it('copes with very deeply nested markup', () => {
      expect(tocOf(`${'<div>'.repeat(5000)}<h2>Deep</h2>${'</div>'.repeat(5000)}\n`)).toEqual([{id: 'deep', text: 'Deep'}])
    })
  })

  describe('matches the output recorded from the previous cheerio-based implementation', () => {
    for (const [index, r] of recorded.entries()) {
      it(`case ${index}: ${JSON.stringify(r.markdown).slice(0, 70)}`, () => {
        const a = article(r.markdown)
        expect(a.parsingError).toBe(r.parsingError)
        expect(a.toc).toEqual(r.toc)
      })
    }
  })

  describe('matches the expectations recorded for documents with raw HTML', () => {
    for (const [index, r] of recordedHtml.entries()) {
      it(`case ${index}: ${JSON.stringify(r.markdown).slice(0, 70)}`, () => {
        const a = article(r.markdown)
        expect(a.parsingError).toBe(r.parsingError)
        expect(a.toc).toEqual(r.toc)
        // The ids in the table are the ids the page's h2 elements actually carry, so each link has somewhere to land.
        expect(headingIds(a.html)).toEqual(a.toc.map(e => e.id))
      })
    }
  })
})
