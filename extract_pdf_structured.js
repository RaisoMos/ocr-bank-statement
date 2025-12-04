#!/usr/bin/env node
/**
 * Structured PDF Text Extractor
 * 
 * This script extracts text from PDFs in proper reading order
 * by sorting text items by their Y,X coordinates
 */

const fs = require('fs').promises;
const path = require('path');

/**
 * Extract text with proper positioning using pdfjs-dist
 */
async function extractStructuredText(pdfPath) {
    try {
        const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js');
        
        const dataBuffer = await fs.readFile(pdfPath);
        const loadingTask = pdfjsLib.getDocument({
            data: new Uint8Array(dataBuffer),
            useSystemFonts: true
        });
        
        const pdfDocument = await loadingTask.promise;
        
        const info = {
            filename: path.basename(pdfPath),
            num_pages: pdfDocument.numPages,
            metadata: {},
            pages: [],
            extraction_method: 'pdfjs-dist-structured'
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

        // Extract text from each page with positioning
        for (let pageNum = 1; pageNum <= pdfDocument.numPages; pageNum++) {
            const page = await pdfDocument.getPage(pageNum);
            const textContent = await page.getTextContent();
            
            // Sort items by Y position (top to bottom), then X position (left to right)
            const sortedItems = textContent.items.sort((a, b) => {
                // Sort by Y first (with tolerance for items on same line)
                const yTolerance = 2;
                if (Math.abs(a.transform[5] - b.transform[5]) > yTolerance) {
                    return b.transform[5] - a.transform[5]; // Higher Y values are at top
                }
                // If on same line, sort by X
                return a.transform[4] - b.transform[4]; // Left to right
            });

            // Group items into lines
            const lines = [];
            let currentLine = [];
            let lastY = null;
            const yTolerance = 2;

            for (const item of sortedItems) {
                const y = item.transform[5];
                
                if (lastY === null || Math.abs(y - lastY) <= yTolerance) {
                    // Same line
                    currentLine.push(item);
                } else {
                    // New line
                    if (currentLine.length > 0) {
                        lines.push(currentLine);
                    }
                    currentLine = [item];
                }
                lastY = y;
            }
            
            // Add last line
            if (currentLine.length > 0) {
                lines.push(currentLine);
            }

            // Convert lines to text
            const pageLines = lines.map(line => {
                return line.map(item => item.str).join(' ');
            });
            const pageText = pageLines.join('\n');
            
            info.pages.push({
                page_number: pageNum,
                text: pageText,
                lines: pageLines,
                line_count: pageLines.length,
                char_count: pageText.length
            });
        }

        return info;
    } catch (error) {
        console.error(`Error extracting PDF: ${error.message}`);
        return null;
    }
}

/**
 * Extract structured bank statement information
 */
function extractBankStatementData(info) {
    if (!info || !info.pages || info.pages.length === 0) return null;

    const data = {
        account: {
            rib: null,
            iban: null,
            agency: null,
            currency: null,
            accountHolder: null,
            periodStart: null,
            periodEnd: null
        },
        balances: {
            opening: null,
            closing: null,
            totalDebits: null,
            totalCredits: null
        },
        transactions: [],
        metadata: {
            filename: info.filename,
            pages: info.num_pages,
            extractedAt: new Date().toISOString()
        }
    };

    // Collect all lines from all pages
    const allLines = [];
    for (const page of info.pages) {
        allLines.push(...page.lines);
    }

    // Extract account information
    for (let i = 0; i < allLines.length; i++) {
        const line = allLines[i];

        // RIB
        if (line.includes('RIB') && /\d{20}/.test(line)) {
            const match = line.match(/(\d{20})/);
            if (match) data.account.rib = match[1];
        }

        // IBAN
        if (/TN\d{2}\s*\d{20}/.test(line)) {
            const match = line.match(/TN\d{2}\s*\d{20}/);
            if (match) data.account.iban = match[0].replace(/\s/g, '');
        }

        // Agency
        if (line.includes('EL GHAZELA') || line.includes('Agence')) {
            const agencyMatch = line.match(/EL GHAZELA|TUNIS|SFAX|SOUSSE/i);
            if (agencyMatch) data.account.agency = agencyMatch[0];
        }

        // Currency
        if (/Devise\s+(TND|USD|EUR)/i.test(line) || /\b(TND|USD|EUR)\b/.test(line)) {
            const match = line.match(/\b(TND|USD|EUR)\b/);
            if (match && !data.account.currency) data.account.currency = match[1];
        }

        // Period dates
        const datePattern = /(\d{2}\/\d{2}\/\d{4})/g;
        const dates = line.match(datePattern);
        if (dates && dates.length >= 2) {
            if (!data.account.periodStart) {
                data.account.periodStart = dates[0];
                data.account.periodEnd = dates[1];
            }
        }

        // Account holder (usually after "STE" or company name patterns)
        if (/STE\s+[A-Z]|IMM\s+[A-Z]|SARL|SA\s/.test(line)) {
            const holderMatch = line.match(/(?:STE|IMM|SARL|SA)\s+[A-Z].+?(?=\s{2,}|$)/);
            if (holderMatch && !data.account.accountHolder) {
                data.account.accountHolder = holderMatch[0].trim();
            }
        }

        // Opening balance
        if (line.includes('SOLDE DEBUT') || line.includes('SOLDE INITIAL')) {
            const match = line.match(/([-]?\d+[,\.]\d+)/);
            if (match) {
                data.balances.opening = parseFloat(match[1].replace(',', '.'));
            }
        }

        // Totals line
        if (line.includes('Totaux') || /^Totaux\s+([-]?\d+[,\.]\d+)\s+([-]?\d+[,\.]\d+)/.test(line)) {
            const amounts = line.match(/([-]?\d+[,\.]\d+)/g);
            if (amounts && amounts.length >= 2) {
                data.balances.totalDebits = parseFloat(amounts[0].replace(',', '.'));
                data.balances.totalCredits = parseFloat(amounts[1].replace(',', '.'));
            }
        }
    }

    // Extract transactions
    const transactionPattern = /^(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+(\d{2}\/\d{2}\/\d{4})\s+([-]?\d+[,\.]\d+)\s*$/;
    
    for (const line of allLines) {
        const match = line.match(transactionPattern);
        if (match) {
            const [_, date, description, valueDate, amount] = match;
            
            // Skip header lines
            if (description.toLowerCase().includes('libellé') || 
                description.toLowerCase().includes('date')) {
                continue;
            }

            const amountValue = parseFloat(amount.replace(',', '.'));
            const transaction = {
                date: date,
                valueDate: valueDate,
                description: description.trim(),
                amount: amountValue,
                type: amountValue < 0 ? 'debit' : 'credit',
                category: categorizeTransaction(description.trim())
            };

            data.transactions.push(transaction);
        }
    }

    // Calculate closing balance if not found
    if (data.balances.totalCredits !== null && data.balances.totalDebits !== null) {
        data.balances.closing = (data.balances.opening || 0) + 
                                 data.balances.totalCredits - 
                                 Math.abs(data.balances.totalDebits);
    }

    // Find closing balance from last page
    const lastPage = info.pages[info.pages.length - 1];
    const lastLines = lastPage.lines.slice(-10); // Check last 10 lines
    for (const line of lastLines) {
        // Look for closing balance pattern
        if (/\d{2}\/\d{2}\/\d{4}\s+([-]?\d+[,\.]\d+)\s+([-]?\d+[,\.]\d+)/.test(line)) {
            const amounts = line.match(/([-]?\d+[,\.]\d+)/g);
            if (amounts && amounts.length >= 1) {
                // Last amount on last page is typically closing balance
                const possibleClosing = parseFloat(amounts[amounts.length - 1].replace(',', '.'));
                if (Math.abs(possibleClosing) < 100000000) { // Sanity check
                    data.balances.closing = possibleClosing;
                }
            }
        }
    }

    return data;
}

/**
 * Categorize a transaction based on description
 */
function categorizeTransaction(description) {
    const desc = description.toUpperCase();
    
    if (desc.includes('RETRAIT DAB') || desc.includes('RETRAIT ESPECES')) {
        return 'ATM Withdrawal';
    } else if (desc.includes('REGLEMENT CB') || desc.includes('PAIEMENT CB')) {
        return 'Card Payment';
    } else if (desc.includes('VIREMENT')) {
        return 'Wire Transfer';
    } else if (desc.includes('COMMISSION') || desc.includes('FRAIS') || desc.includes('TVA')) {
        return 'Fee/Commission';
    } else if (desc.includes('PAIEMENT PRELEVEMENT') || desc.includes('PRELEVEMENT')) {
        return 'Direct Debit';
    } else if (desc.includes('CHEQUE')) {
        return 'Check';
    } else if (desc.includes('SALAIRE') || desc.includes('VIREMENT SALAIRE')) {
        return 'Salary';
    } else {
        return 'Other';
    }
}

/**
 * Print formatted output
 */
function printOutput(info) {
    if (!info) return;

    console.log('\n' + '='.repeat(80));
    console.log(`PDF: ${info.filename}`);
    console.log('='.repeat(80));
    console.log(`Pages: ${info.num_pages}`);
    console.log(`Method: ${info.extraction_method}`);
    console.log('='.repeat(80));

    for (const page of info.pages) {
        console.log(`\n${'='.repeat(80)}`);
        console.log(`PAGE ${page.page_number} (${page.line_count} lines, ${page.char_count} characters)`);
        console.log('='.repeat(80));
        console.log(page.text);
    }
}

/**
 * Print extracted bank statement data
 */
function printBankStatementData(data) {
    if (!data) return;

    console.log('\n' + '='.repeat(80));
    console.log('EXTRACTED BANK STATEMENT DATA');
    console.log('='.repeat(80));

    // Account Information
    console.log('\n📋 ACCOUNT INFORMATION:');
    console.log('-'.repeat(80));
    if (data.account.accountHolder) console.log(`  Account Holder: ${data.account.accountHolder}`);
    if (data.account.rib) console.log(`  RIB: ${data.account.rib}`);
    if (data.account.iban) console.log(`  IBAN: ${data.account.iban}`);
    if (data.account.agency) console.log(`  Agency: ${data.account.agency}`);
    if (data.account.currency) console.log(`  Currency: ${data.account.currency}`);
    if (data.account.periodStart && data.account.periodEnd) {
        console.log(`  Period: ${data.account.periodStart} to ${data.account.periodEnd}`);
    }

    // Balances
    console.log('\n💰 BALANCES:');
    console.log('-'.repeat(80));
    const curr = data.account.currency || 'TND';
    if (data.balances.opening !== null) {
        console.log(`  Opening Balance: ${data.balances.opening.toFixed(3)} ${curr}`);
    }
    if (data.balances.closing !== null) {
        console.log(`  Closing Balance: ${data.balances.closing.toFixed(3)} ${curr}`);
    }
    if (data.balances.totalDebits !== null) {
        console.log(`  Total Debits: ${data.balances.totalDebits.toFixed(3)} ${curr}`);
    }
    if (data.balances.totalCredits !== null) {
        console.log(`  Total Credits: ${data.balances.totalCredits.toFixed(3)} ${curr}`);
    }

    // Transactions Summary
    console.log('\n📊 TRANSACTIONS SUMMARY:');
    console.log('-'.repeat(80));
    console.log(`  Total Transactions: ${data.transactions.length}`);
    
    const debits = data.transactions.filter(t => t.type === 'debit');
    const credits = data.transactions.filter(t => t.type === 'credit');
    console.log(`  Debits: ${debits.length} transactions`);
    console.log(`  Credits: ${credits.length} transactions`);

    // Category breakdown
    const categories = {};
    for (const tx of data.transactions) {
        categories[tx.category] = (categories[tx.category] || 0) + 1;
    }
    
    console.log('\n📁 BY CATEGORY:');
    console.log('-'.repeat(80));
    for (const [category, count] of Object.entries(categories)) {
        const categoryTxs = data.transactions.filter(t => t.category === category);
        const total = categoryTxs.reduce((sum, t) => sum + Math.abs(t.amount), 0);
        console.log(`  ${category}: ${count} transactions, ${total.toFixed(3)} ${curr}`);
    }

    // Transaction details
    console.log('\n📝 TRANSACTIONS:');
    console.log('-'.repeat(80));
    console.log('  Date       | Type | Amount            | Category          | Description');
    console.log('-'.repeat(80));
    
    for (const tx of data.transactions) {
        const type = tx.type === 'debit' ? 'DR' : 'CR';
        const amount = `${tx.amount.toFixed(3)} ${curr}`.padEnd(15);
        const category = tx.category.padEnd(15);
        const desc = tx.description.substring(0, 35);
        console.log(`  ${tx.date} | ${type}   | ${amount} | ${category} | ${desc}`);
    }

    console.log('\n' + '='.repeat(80));
}

/**
 * Save to JSON
 */
async function saveToJson(info, outputPath) {
    try {
        await fs.writeFile(outputPath, JSON.stringify(info, null, 2), 'utf-8');
        console.log(`\n✅ Saved to: ${outputPath}`);
    } catch (error) {
        console.error(`Error saving file: ${error.message}`);
    }
}

/**
 * Save to text file
 */
async function saveToText(info, outputPath) {
    try {
        let content = '';
        for (const page of info.pages) {
            content += '='.repeat(80) + '\n';
            content += `PAGE ${page.page_number}\n`;
            content += '='.repeat(80) + '\n';
            content += page.text + '\n\n';
        }
        await fs.writeFile(outputPath, content, 'utf-8');
        console.log(`✅ Saved text to: ${outputPath}`);
    } catch (error) {
        console.error(`Error saving text file: ${error.message}`);
    }
}

/**
 * Main function
 */
async function main() {
    const args = process.argv.slice(2);
    
    const options = {
        pdfFile: null,
        output: null,
        textOutput: null,
        quiet: false,
        raw: false
    };

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        
        if (arg === '--help' || arg === '-h') {
            console.log(`
Usage: node extract_pdf_structured.js <pdf_file> [options]

Options:
  --output, -o <file>      Save extracted data to JSON file
  --text-output, -t <file> Save to text file
  --raw                    Output raw text instead of structured data
  --quiet, -q              Suppress output to console
  --help, -h               Show this help

Examples:
  node extract_pdf_structured.js zitouna.pdf
  node extract_pdf_structured.js zitouna.pdf -o data.json
  node extract_pdf_structured.js zitouna.pdf --raw -t text.txt
            `);
            process.exit(0);
        } else if ((arg === '--output' || arg === '-o') && i + 1 < args.length) {
            options.output = args[++i];
        } else if ((arg === '--text-output' || arg === '-t') && i + 1 < args.length) {
            options.textOutput = args[++i];
        } else if (arg === '--quiet' || arg === '-q') {
            options.quiet = true;
        } else if (arg === '--raw') {
            options.raw = true;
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

    console.log(`Extracting text from: ${options.pdfFile}`);
    
    // Extract with proper structure
    const info = await extractStructuredText(options.pdfFile);
    
    if (!info) {
        console.error('Error: Failed to extract PDF');
        process.exit(1);
    }

    // Extract structured bank data (unless raw mode)
    let bankData = null;
    if (!options.raw) {
        bankData = extractBankStatementData(info);
    }

    // Display output
    if (!options.quiet) {
        if (options.raw) {
            printOutput(info);
        } else if (bankData) {
            printBankStatementData(bankData);
        }
    }

    // Save outputs
    if (options.output) {
        const dataToSave = options.raw ? info : bankData;
        await saveToJson(dataToSave, options.output);
    }

    if (options.textOutput) {
        await saveToText(info, options.textOutput);
    }

    if (!options.output && !options.textOutput && !options.quiet) {
        console.log('\n💡 Tip: Use -o to save JSON or -t to save text file');
    }
}

// Run
if (require.main === module) {
    main().catch(error => {
        console.error('Fatal error:', error);
        process.exit(1);
    });
}

module.exports = { extractStructuredText, extractBankStatementData, categorizeTransaction };
