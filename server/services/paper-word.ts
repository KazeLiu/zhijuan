import JSZip from 'jszip'
import type { PaperDocument, PaperLayout, PaperTextRun } from '../../shared/types/paper'
import { arrangePaperOptions } from '../../shared/utils/paper-layout'

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const DOCUMENT_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const escaped = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }

const xmlText = (text: string) => text.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
  .replace(/[&<>"']/gu, (char) => escaped[char as keyof typeof escaped])

function wordRun(text: string, bold = false): string {
  const content = text.split(/(\r\n|[\n\r\t])/u).map((part) => {
    if (part === '\t') return '<w:tab/>'
    if (part === '\n' || part === '\r' || part === '\r\n') return '<w:br/>'
    return part ? `<w:t xml:space="preserve">${xmlText(part)}</w:t>` : ''
  }).join('')
  return content ? `<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}${content}</w:r>` : ''
}

function paragraph(runs: PaperTextRun[], layout: PaperLayout, properties: string): string {
  return `<w:p><w:pPr>${properties}</w:pPr>${runs.map(({ text, answer }) => wordRun(text, answer === true && layout.boldAnswers)).join('')}</w:p>`
}

export async function buildPaperWord(paper: PaperDocument, layout: PaperLayout): Promise<Buffer> {
  const line = Math.round(layout.lineHeight * 240)
  const spacing = (after: number, before = 0) => `<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="auto"/>`
  const body = [paragraph([{ text: paper.title }], layout, '<w:pStyle w:val="Title"/><w:keepNext/>')]
  for (const item of paper.items) {
    if (item.sectionTitle) {
      body.push(paragraph([{ text: item.sectionTitle }], layout, '<w:pStyle w:val="PaperSection"/><w:keepNext/>' + spacing(60, item.number === 1 ? 0 : 160)))
    }
    if (item.material !== null) {
      body.push(paragraph([{ text: `${item.number}. 情景材料\n${item.material}` }], layout,
        '<w:keepNext/>' + spacing(60, 40)))
    }
    item.questions.forEach((question, index) => {
      const options = arrangePaperOptions(question.options, layout)
      const gap = index === item.questions.length - 1 ? Math.round(layout.questionGap * 20) : 40
      const indent = item.material === null ? '' : '<w:ind w:left="120"/>'
      body.push(paragraph([{ text: question.number }, ...question.stem], layout,
        (options.length ? '<w:keepNext/>' : '') + spacing(options.length ? 0 : gap) + indent))
      options.forEach((option, i) => body.push(paragraph([{ text: option }], layout,
        spacing(i === options.length - 1 ? gap : 0) + `<w:ind w:left="${item.material === null ? 240 : 360}"/>`)))
    })
  }
  const margin = Math.round(layout.margin / 25.4 * 1440)
  const zip = new JSZip()
  zip.file('[Content_Types].xml', `${XML}
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
    </Types>`)
  zip.file('_rels/.rels', `${XML}<Relationships xmlns="${PACKAGE_RELS}">
    <Relationship Id="rId1" Type="${DOCUMENT_RELS}/officeDocument" Target="word/document.xml"/>
    </Relationships>`)
  zip.file('word/_rels/document.xml.rels', `${XML}<Relationships xmlns="${PACKAGE_RELS}">
    <Relationship Id="rId1" Type="${DOCUMENT_RELS}/styles" Target="styles.xml"/>
    </Relationships>`)
  zip.file('word/document.xml', `${XML}<w:document xmlns:w="${W}"><w:body>${body.join('')}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/>
    <w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="240" w:footer="240" w:gutter="0"/>
    </w:sectPr></w:body></w:document>`)
  const size = Math.round(layout.fontSize * 2)
  const font = xmlText(layout.font)
  zip.file('word/styles.xml', `${XML}<w:styles xmlns:w="${W}">
    <w:docDefaults>
      <w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}"/>
        <w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:lang w:val="zh-CN" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault>
      <w:pPrDefault><w:pPr>${spacing(0)}</w:pPr></w:pPrDefault>
    </w:docDefaults>
    <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
    <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/>
      <w:pPr>${spacing(160)}<w:jc w:val="center"/></w:pPr>
      <w:rPr><w:b/><w:sz w:val="${size + 10}"/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="PaperSection"><w:name w:val="题型标题"/><w:basedOn w:val="Normal"/>
      <w:rPr><w:b/><w:sz w:val="${size + 3}"/></w:rPr></w:style>
    </w:styles>`)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}
