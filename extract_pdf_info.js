#!/usr/bin/env node
/**
 * PDF Information Extractor (Node.js)
 * 
 * This script extracts various information from PDF files including:
 * - Text content
 * - Metadata (title, author, creation date, etc.)
 * - Number of pages
 * - Basic document structure
 */

const fs = require('fs').promises;
const path = require('path');
const pdfParse = require('pdf-parse');

/**
 * Extract information from PDF using pdf-parse
 */
async function extractPdfInfo(pdfPath) {
    try {
        const dataBuffer = await fs.readFile(pdfPath);
        const data = await pdfParse(dataBuffer, {
            // Extract text from each page separately
            pagerender: async (pageData) => {
                return pageData.getTextContent().then((textContent) => {
                    return textContent.items.map(item => item.str).join(' ');
                });
            }
        });

        const info = {
            filename: path.basename(pdfPath),
            num_pages: data.numpages,
            metadata: {
                title: data.info?.Title || 'N/A',
                author: data.info?.Author || 'N/A',
                subject: data.info?.Subject || 'N/A',
                creator: data.info?.Creator || 'N/A',
                producer: data.info?.Producer || 'N/A',
                creation_date: data.info?.CreationDate || 'N/A',
                modification_date: data.info?.ModDate || 'N/A'
            },
            text_content: [],
            extraction_method: 'pdf-parse'
        };

        // Extract full text
        const fullText = data.text;
        
        // Split by page if possible, otherwise use the full text
        // Note: pdf-parse doesn't provide easy per-page text, so we'll use a workaround
        const pages = fullText.split(/\f/); // Form feed character often separates pages
        
        if (pages.length === data.numpages || pages.length === data.numpages + 1) {
            // Successfully split by pages
            pages.forEach((pageText, index) => {
                if (pageText.trim()) {
                    info.text_content.push({
                        page: index + 1,
                        text: pageText,
                        char_count: pageText.length
                    });
                }
            });
        } else {
            // Fallback: put all text in one entry
            info.text_content.push({
                page: 1,
                text: fullText,
                char_count: fullText.length,
                note: 'All pages combined (page separation not detected)'
            });
        }

        return info;
    } catch (error) {
        console.error(`Error extracting PDF: ${error.message}`);
        return null;
    }
}

/**
 * Extract detailed information using pdfjs-dist (better page separation)
 */
async function extractWithPdfJs(pdfPath) {
    try {
        const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js');
        
        const dataBuffer = await fs.readFile(pdfPath, 'utf-8');
        const loadingTask = pdfjsLib.getDocument({
            data: new Uint8Array(dataBuffer),
            useSystemFonts: true
        });
        
        const pdfDocument = await loadingTask.promise;
        
        const info = {
            filename: path.basename(pdfPath),
            num_pages: pdfDocument.numPages,
            metadata: {},
            text_content: [],
            extraction_method: 'pdfjs-dist'
        };

        // Extract metadata
        const metadata = await pdfDocument.getMetadata();
        if (metadata.info) {
            info.metadata = {
                title: metadata.info.Title || 'N/A',
                author: metadata.info.Author || 'N/A',
                subject: metadata.info.Subject || 'N/A',
                creator: metadata.info.Creator || 'N/A',
                producer: metadata.info.Producer || 'N/A',
                creation_date: metadata.info.CreationDate || 'N/A',
                modification_date: metadata.info.ModDate || 'N/A'
            };
        }

        // Extract text from each page
        for (let pageNum = 1; pageNum <= pdfDocument.numPages; pageNum++) {
            const page = await pdfDocument.getPage(pageNum);
            const textContent = await page.getTextContent();
            const pageText = textContent.items.map(item => item.str).join(' ');
            info.text_content.push({
                page: pageNum,
                text: pageText,
                char_count: pageText.length
            });
        }

        return info;
    } catch (error) {
        console.error(`Error extracting with pdfjs-dist: ${error.message}`);
        return null;
    }
}

/**
 * Print a summary of extracted information
 */
function printSummary(info) {
    if (!info) return;

    console.log('\n' + '='.repeat(80));
    console.log(`PDF INFORMATION SUMMARY: ${info.filename}`);
    console.log('='.repeat(80));

    console.log(`\n📄 Number of Pages: ${info.num_pages}`);
    console.log(`🔧 Extraction Method: ${info.extraction_method}`);

    // Print metadata
    console.log('\n📋 METADATA:');
    console.log('-'.repeat(80));
    if (info.metadata && Object.keys(info.metadata).length > 0) {
        for (const [key, value] of Object.entries(info.metadata)) {
            console.log(`  ${key.charAt(0).toUpperCase() + key.slice(1)}: ${value}`);
        }
    } else {
        console.log('  No metadata available');
    }

    // Print text summary
    console.log('\n📝 TEXT CONTENT SUMMARY:');
    console.log('-'.repeat(80));
    const totalChars = info.text_content.reduce((sum, page) => sum + page.char_count, 0);
    console.log(`  Total characters extracted: ${totalChars.toLocaleString()}`);

    for (const pageInfo of info.text_content) {
        const preview = pageInfo.text.substring(0, 100).replace(/\n/g, ' ');
        console.log(`\n  Page ${pageInfo.page}: ${pageInfo.char_count} characters`);
        if (preview) {
            console.log(`    Preview: ${preview}...`);
        }
        if (pageInfo.note) {
            console.log(`    Note: ${pageInfo.note}`);
        }
    }
}

/**
 * Save extracted information to a JSON file
 */
async function saveToFile(info, outputPath) {
    try {
        await fs.writeFile(outputPath, JSON.stringify(info, null, 2), 'utf-8');
        console.log(`\n✅ Full extraction saved to: ${outputPath}`);
    } catch (error) {
        console.error(`Error saving to file: ${error.message}`);
    }
}

/**
 * Save only the extracted text to a plain text file
 */
async function saveTextOnly(info, outputPath) {
    try {
        let textContent = '';
        for (const pageInfo of info.text_content) {
            textContent += '='.repeat(80) + '\n';
            textContent += `Page ${pageInfo.page}\n`;
            textContent += '='.repeat(80) + '\n\n';
            textContent += pageInfo.text;
            textContent += '\n\n';
        }
        await fs.writeFile(outputPath, textContent, 'utf-8');
        console.log(`✅ Text content saved to: ${outputPath}`);
    } catch (error) {
        console.error(`Error saving text file: ${error.message}`);
    }
}

/**
 * Main function
 */
async function main() {
    const args = process.argv.slice(2);
    
    // Simple argument parsing
    const options = {
        pdfFile: null,
        method: 'auto',
        output: null,
        textOutput: null,
        quiet: false
    };

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        
        if (arg === '--help' || arg === '-h') {
            console.log(`
Usage: node extract_pdf_info.js <pdf_file> [options]

Options:
  --method <method>        Extraction method: 'pdf-parse', 'pdfjs', or 'auto' (default: auto)
  --output, -o <file>      Save full extraction to JSON file
  --text-output, -t <file> Save extracted text to plain text file
  --quiet, -q              Suppress summary output to console
  --help, -h               Show this help message

Examples:
  node extract_pdf_info.js zitouna.pdf
  node extract_pdf_info.js zitouna.pdf --method pdfjs
  node extract_pdf_info.js zitouna.pdf --output output.json
  node extract_pdf_info.js zitouna.pdf --text-output extracted_text.txt
  node extract_pdf_info.js zitouna.pdf -o full.json -t text.txt
            `);
            process.exit(0);
        } else if (arg === '--method' && i + 1 < args.length) {
            options.method = args[++i];
        } else if ((arg === '--output' || arg === '-o') && i + 1 < args.length) {
            options.output = args[++i];
        } else if ((arg === '--text-output' || arg === '-t') && i + 1 < args.length) {
            options.textOutput = args[++i];
        } else if (arg === '--quiet' || arg === '-q') {
            options.quiet = true;
        } else if (!arg.startsWith('-')) {
            options.pdfFile = arg;
        }
    }

    if (!options.pdfFile) {
        console.error('Error: Please provide a PDF file path');
        console.log('Use --help for usage information');
        process.exit(1);
    }

    // Check if file exists
    try {
        await fs.access(options.pdfFile);
    } catch {
        console.error(`Error: File '${options.pdfFile}' not found`);
        process.exit(1);
    }

    if (!options.pdfFile.toLowerCase().endsWith('.pdf')) {
        console.warn(`Warning: File '${options.pdfFile}' may not be a PDF file`);
    }

    // Extract information
    let info = null;

    if (options.method === 'auto') {
        console.log('Attempting extraction with pdfjs-dist...');
        info = await extractWithPdfJs(options.pdfFile);
        if (!info) {
            console.log('Falling back to pdf-parse...');
            info = await extractPdfInfo(options.pdfFile);
        }
    } else if (options.method === 'pdfjs') {
        info = await extractWithPdfJs(options.pdfFile);
    } else {
        info = await extractPdfInfo(options.pdfFile);
    }

    if (!info) {
        console.error('Error: Failed to extract information from PDF');
        process.exit(1);
    }

    for (const page of info.text_content) {
        console.log('--------------------------------')
        console.log(page.text)
        console.log('--------------------------------')
    }

    // Display summary
    if (!options.quiet) {
        // printSummary(info);
    }

    // Save outputs
    // if (options.output) {
    //     await saveToFile(info, options.output);
    // }

    // if (options.textOutput) {
    //     await saveTextOnly(info, options.textOutput);
    // }

    // if (!options.output && !options.textOutput && !options.quiet) {
    //     console.log('\n💡 Tip: Use --output to save full extraction or --text-output to save text only');
    // }
}

// Run main function
if (require.main === module) {
    main().catch(error => {
        console.error('Fatal error:', error);
        process.exit(1);
    });
}

module.exports = { extractPdfInfo, extractWithPdfJs };

