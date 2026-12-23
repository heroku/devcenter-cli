import {readFileSync} from 'node:fs'
import {describe, expect, it} from 'vitest'

import {ArticleFile} from '../../src/lib/article-file.js'

type Recorded = {markdown: string; parsingError?: string; toc: Array<{id: string; text: string}>}

// The expected values in this fixture were recorded from the previous implementation, which rendered the
// markdown to HTML, re-parsed that HTML with cheerio and read the text and id of every <h2>. The table of
// contents is now built from markdown-it's tokens instead, and these cases pin it to produce exactly the
// same ids and text (including the awkward cases: images, soft and hard breaks, entities, nesting, duplicates).
const recorded: Recorded[] = JSON.parse(readFileSync(new URL('../fixtures/article-toc.json', import.meta.url), 'utf8'))

const tocOf = (content: string) => new ArticleFile({content, metadata: {id: 1, title: 'T'}}).toc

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
    const broken = new ArticleFile({content: '## lone surrogate \uD800', metadata: {id: 1, title: 'T'}})
    expect(broken.parsingError).toBeDefined()
    expect(broken.toc).toEqual([])
  })

  describe('matches the output recorded from the previous cheerio-based implementation', () => {
    for (const [index, r] of recorded.entries()) {
      it(`case ${index}: ${JSON.stringify(r.markdown).slice(0, 70)}`, () => {
        const article = new ArticleFile({content: r.markdown, metadata: {id: 1, title: 'T'}})
        expect(article.parsingError).toBe(r.parsingError)
        expect(article.toc).toEqual(r.toc)
      })
    }
  })
})
