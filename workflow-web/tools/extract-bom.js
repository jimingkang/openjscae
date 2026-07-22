const fs = require('fs')
const path = require('path')
const JSZip = require('jszip')

const workbookPath = path.resolve(__dirname, '../../HES0600-LHAA01multi-level BOM.xlsm')
const outputPath = path.resolve(__dirname, '../bom-data.js')

function attr (source, name) {
  const match = source.match(new RegExp(`${name}="([^"]*)"`))
  return match && match[1]
}

function decode (value) {
  return String(value || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
}

function clean (value) {
  return decode(value)
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .trim()
}

function columnNumber (column) {
  return [...column].reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0)
}

function columnName (number) {
  let result = ''
  let current = number
  while (current > 0) {
    const mod = (current - 1) % 26
    result = String.fromCharCode(65 + mod) + result
    current = (current - mod - 1) / 26
  }
  return result
}

function splitRef (ref) {
  const match = String(ref || '').match(/^([A-Z]+)(\d+)$/)
  return match && { column: match[1], row: Number(match[2]) }
}

function normalizeOperation (value) {
  return clean(value).replace(/\n.*/, '')
}

function numericValue (value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

async function readSheetCells (zip, sheetPath) {
  const sharedStringsXml = await zip.file('xl/sharedStrings.xml').async('string')
  const sharedStrings = [...sharedStringsXml.matchAll(/<si[\s\S]*?<\/si>/g)]
    .map(match => clean([...match[0].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(item => item[1]).join('')))

  const xml = await zip.file(sheetPath).async('string')
  const cells = {}

  for (const match of xml.matchAll(/<c\s+([^>]*)>([\s\S]*?)<\/c>/g)) {
    const attributes = match[1]
    const body = match[2]
    const ref = attr(attributes, 'r')
    const type = attr(attributes, 't')
    let value = ''

    if (type === 's') {
      const valueMatch = body.match(/<v>(.*?)<\/v>/)
      if (valueMatch) value = sharedStrings[Number(valueMatch[1])] || ''
    } else if (type === 'inlineStr') {
      value = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(item => item[1]).join('')
    } else {
      const valueMatch = body.match(/<v>(.*?)<\/v>/)
      if (valueMatch) value = valueMatch[1]
    }

    if (ref) cells[ref] = clean(value)
  }

  const rows = Object.keys(cells)
    .map(splitRef)
    .filter(Boolean)
    .map(ref => ref.row)

  return {
    cells,
    maxRow: Math.max(...rows)
  }
}

async function main () {
  const zip = await JSZip.loadAsync(fs.readFileSync(workbookPath))
  const { cells, maxRow } = await readSheetCells(zip, 'xl/worksheets/sheet1.xml')

  const operationColumns = []
  for (let columnIndex = columnNumber('J'); columnIndex <= columnNumber('Z'); columnIndex++) {
    const column = columnName(columnIndex)
    const operation = normalizeOperation(cells[`${column}1`])
    if (operation) operationColumns.push({ column, operation })
  }

  const operations = operationColumns.reduce((acc, { operation }) => {
    acc[operation] = []
    return acc
  }, {})

  let currentAssembly = null

  for (let row = 3; row <= maxRow; row++) {
    const partNo = cells[`C${row}`]
    if (!partNo) continue

    const englishDescription = /^\d+(\.\d+)?$/.test(cells[`E${row}`] || '') ? '' : cells[`E${row}`]
    const chineseDescription = cells[`D${row}`]
    const qty = numericValue(cells[`F${row}`])
    const totalQty = numericValue(cells[`I${row}`])
    const uom = cells[`G${row}`] || ''
    const isAssembly = /^S0-/.test(partNo)
    const assembly = isAssembly
      ? {
          partNo,
          description: englishDescription || chineseDescription || partNo
        }
      : currentAssembly

    for (const { column, operation } of operationColumns) {
      const operationValue = cells[`${column}${row}`]
      if (!operationValue) continue

      operations[operation].push({
        row,
        partNo,
        description: englishDescription || chineseDescription || partNo,
        chineseDescription,
        qty,
        totalQty,
        uom,
        operationValue,
        assembly,
        category: isAssembly ? 'assembly' : 'component'
      })
    }

    if (isAssembly) currentAssembly = assembly
  }

  const bomData = {
    product: {
      partNo: cells.C2 || 'HES0600-LHAA01',
      description: cells.D2 || ''
    },
    source: path.basename(workbookPath),
    operations
  }

  const generated = `window.BOM_DATA = ${JSON.stringify(bomData, null, 2)}\n`
  fs.writeFileSync(outputPath, generated)
  console.log(`Generated BOM data for ${Object.keys(operations).length} operations at ${outputPath}`)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
