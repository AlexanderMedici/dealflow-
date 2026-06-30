import PDFDocument from 'pdfkit'
import fs from 'fs'
import path from 'path'

export function generateCarrierPDF(carriers, outputPath) {
  return new Promise((resolve, reject) => {
    const dir = path.dirname(outputPath)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })

    const doc = new PDFDocument({ margin: 40 })
    const stream = fs.createWriteStream(outputPath)
    doc.pipe(stream)

    doc.fontSize(20).text('FMCSA New Carrier Report', { align: 'center' })
    doc.fontSize(10).text(`Generated: ${new Date().toLocaleString()}`, { align: 'center' })
    doc.moveDown()

    if (!carriers.length) {
      doc.text('No new carriers found in this time window.')
    }

    carriers.forEach((c, i) => {
      doc.fontSize(12).text(`${i + 1}. DOT# ${c.dotNumber} — ${c.legalName || 'Unknown'}`)
      if (c.dbaName) doc.fontSize(10).text(`   DBA: ${c.dbaName}`)
      const addr = c.address
      if (addr) {
        const line = [addr.street, addr.city, addr.state, addr.zip, addr.country]
          .filter(Boolean)
          .join(', ')
        if (line) doc.fontSize(10).text(`   Address: ${line}`)
      }
      if (c.phone) doc.fontSize(10).text(`   Phone: ${c.phone}`)
      if (c.addDate) doc.fontSize(10).text(`   Registered: ${new Date(c.addDate).toLocaleDateString()}`)
      doc.moveDown(0.5)
    })

    doc.end()
    stream.on('finish', () => resolve(outputPath))
    stream.on('error', reject)
  })
}
