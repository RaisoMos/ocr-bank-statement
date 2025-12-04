#!/usr/bin/env node
/**
 * Enhanced Transaction Parser for Structured Bank Statements
 * Works with the structured extraction format
 */

const fs = require('fs').promises;

/**
 * Parse transactions from structured text (line by line)
 */
function parseTransactionsFromLines(lines) {
    const transactions = [];
    
    // Pattern for transaction lines: DD/MM/YYYY   DESCRIPTION   DD/MM/YYYY   AMOUNT
    const transactionPattern = /^(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+(\d{2}\/\d{2}\/\d{4})\s+([-]?\d+[,\.]\d+)\s*$/;
    
    for (const line of lines) {
        const match = line.match(transactionPattern);
        if (match) {
            const [_, date, description, valueDate, amount] = match;
            
            const cleanDescription = description.trim();
            const amountValue = parseFloat(amount.replace(',', '.'));
            
            // Skip if it looks like a header or invalid
            if (cleanDescription.toLowerCase().includes('libellé') || 
                cleanDescription.toLowerCase().includes('date')) {
                continue;
            }
            
            transactions.push({
                date: date,
                valueDate: valueDate,
                description: cleanDescription,
                amount: amountValue,
                type: amountValue < 0 ? 'debit' : 'credit'
            });
        }
    }
    
    return transactions;
}

/**
 * Extract account info from structured data
 */
function extractAccountInfo(pages) {
    const info = {
        rib: null,
        iban: null,
        agency: null,
        currency: null,
        accountHolder: null,
        periodStart: null,
        periodEnd: null,
        openingBalance: null,
        closingBalance: null
    };
    
    if (pages.length === 0) return info;
    
    const firstPage = pages[0];
    const lines = firstPage.lines || [];
    
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        
        // RIB
        if (line.includes('RIB') && /\d{20}/.test(line)) {
            const match = line.match(/(\d{20})/);
            if (match) info.rib = match[1];
        }
        
        // IBAN
        if (line.includes('IBAN') || line.startsWith('TN')) {
            const match = line.match(/TN\d{2}\s*\d{20}/);
            if (match) info.iban = match[0].replace(/\s/g, '');
        }
        
        // Agency
        if (line.includes('Agence') || line.includes('EL GHAZELA')) {
            if (i + 1 < lines.length && lines[i + 1].includes('EL GHAZELA')) {
                info.agency = lines[i + 1].trim();
            } else if (line.includes('EL GHAZELA')) {
                info.agency = 'EL GHAZELA';
            }
        }
        
        // Currency
        if (line.includes('Devise') && /TND|USD|EUR/.test(line)) {
            const match = line.match(/TND|USD|EUR/);
            if (match) info.currency = match[0];
        }
        
        // Period dates
        const datePattern = /(\d{2}\/\d{2}\/\d{4})/g;
        const dates = line.match(datePattern);
        if (dates && dates.length >= 2 && line.includes('Date du')) {
            info.periodStart = dates[0];
            info.periodEnd = dates[1];
        }
        
        // Account holder
        if (line.includes('STE AURAX') || (i > 0 && lines[i-1].includes('bonne réception'))) {
            if (line.includes('STE AURAX')) {
                info.accountHolder = line.trim();
            }
        }
        
        // Opening balance
        if (line.includes('SOLDE DEBUT')) {
            const match = line.match(/([-]?\d+[,\.]\d+)/);
            if (match) info.openingBalance = parseFloat(match[1].replace(',', '.'));
        }
    }
    
    // Closing balance from last page
    if (pages.length > 1) {
        const lastPage = pages[pages.length - 1];
        const lastLines = lastPage.lines || [];
        
        for (const line of lastLines) {
            if (line.includes('Solde au') || /^\s*\d{2}\/\d{2}\/\d{4}\s+[-]?\d+[,\.]\d+\s+[-]?\d+[,\.]\d+/.test(line)) {
                const amounts = line.match(/([-]?\d+[,\.]\d+)/g);
                if (amounts && amounts.length >= 1) {
                    info.closingBalance = parseFloat(amounts[amounts.length - 1].replace(',', '.'));
                }
            }
        }
    }
    
    return info;
}

/**
 * Categorize transactions
 */
function categorizeTransactions(transactions) {
    const categories = {
        'ATM Withdrawals': [],
        'Card Payments': [],
        'Wire Transfers': [],
        'Commissions & Fees': [],
        'Direct Debits': [],
        'Other': []
    };

    for (const transaction of transactions) {
        const desc = transaction.description.toUpperCase();
        
        if (desc.includes('RETRAIT DAB') || desc.includes('RETRAIT ESPECES')) {
            categories['ATM Withdrawals'].push(transaction);
        } else if (desc.includes('REGLEMENT CB')) {
            categories['Card Payments'].push(transaction);
        } else if (desc.includes('VIREMENT')) {
            categories['Wire Transfers'].push(transaction);
        } else if (desc.includes('COMMISSION') || desc.includes('FRAIS') || desc.includes('TVA')) {
            categories['Commissions & Fees'].push(transaction);
        } else if (desc.includes('PAIEMENT PRELEVEMENT')) {
            categories['Direct Debits'].push(transaction);
        } else {
            categories['Other'].push(transaction);
        }
    }

    return categories;
}

/**
 * Calculate statistics
 */
function calculateStats(transactions, accountInfo) {
    const stats = {
        totalTransactions: transactions.length,
        totalDebits: 0,
        totalCredits: 0,
        debitCount: 0,
        creditCount: 0,
        averageDebit: 0,
        averageCredit: 0,
        openingBalance: accountInfo.openingBalance || 0,
        closingBalance: accountInfo.closingBalance || 0,
        netChange: 0
    };

    for (const transaction of transactions) {
        if (transaction.type === 'debit') {
            stats.totalDebits += Math.abs(transaction.amount);
            stats.debitCount++;
        } else {
            stats.totalCredits += transaction.amount;
            stats.creditCount++;
        }
    }

    stats.averageDebit = stats.debitCount > 0 ? stats.totalDebits / stats.debitCount : 0;
    stats.averageCredit = stats.creditCount > 0 ? stats.totalCredits / stats.creditCount : 0;
    stats.netChange = stats.totalCredits - stats.totalDebits;

    return stats;
}

/**
 * Print comprehensive report
 */
function printReport(accountInfo, transactions, categories, stats) {
    console.log('\n' + '='.repeat(80));
    console.log('BANK STATEMENT ANALYSIS');
    console.log('='.repeat(80));

    // Account information
    console.log('\n📋 ACCOUNT INFORMATION:');
    console.log('-'.repeat(80));
    if (accountInfo.accountHolder) console.log(`  Account Holder: ${accountInfo.accountHolder}`);
    if (accountInfo.rib) console.log(`  RIB: ${accountInfo.rib}`);
    if (accountInfo.iban) console.log(`  IBAN: ${accountInfo.iban}`);
    if (accountInfo.agency) console.log(`  Agency: ${accountInfo.agency}`);
    if (accountInfo.currency) console.log(`  Currency: ${accountInfo.currency}`);
    if (accountInfo.periodStart && accountInfo.periodEnd) {
        console.log(`  Period: ${accountInfo.periodStart} to ${accountInfo.periodEnd}`);
    }

    // Balance information
    console.log('\n💰 BALANCE:');
    console.log('-'.repeat(80));
    console.log(`  Opening Balance: ${stats.openingBalance.toFixed(3)} ${accountInfo.currency || 'TND'}`);
    console.log(`  Closing Balance: ${stats.closingBalance.toFixed(3)} ${accountInfo.currency || 'TND'}`);
    console.log(`  Net Change: ${stats.netChange.toFixed(3)} ${accountInfo.currency || 'TND'}`);

    // Statistics
    console.log('\n📊 TRANSACTION STATISTICS:');
    console.log('-'.repeat(80));
    console.log(`  Total Transactions: ${stats.totalTransactions}`);
    console.log(`  Debits: ${stats.debitCount} transactions, ${stats.totalDebits.toFixed(3)} ${accountInfo.currency || 'TND'}`);
    console.log(`  Credits: ${stats.creditCount} transactions, ${stats.totalCredits.toFixed(3)} ${accountInfo.currency || 'TND'}`);
    console.log(`  Average Debit: ${stats.averageDebit.toFixed(3)} ${accountInfo.currency || 'TND'}`);
    console.log(`  Average Credit: ${stats.averageCredit.toFixed(3)} ${accountInfo.currency || 'TND'}`);

    // Category breakdown
    console.log('\n📁 TRANSACTION CATEGORIES:');
    console.log('-'.repeat(80));
    
    for (const [category, items] of Object.entries(categories)) {
        if (items.length > 0) {
            const total = items.reduce((sum, t) => sum + Math.abs(t.amount), 0);
            console.log(`\n  ${category}: ${items.length} transactions, ${total.toFixed(3)} ${accountInfo.currency || 'TND'}`);
            
            const preview = items.slice(0, 3);
            for (const transaction of preview) {
                const amountStr = transaction.amount.toFixed(3).padStart(12);
                console.log(`    ${transaction.date} ${amountStr} ${accountInfo.currency || 'TND'} - ${transaction.description.substring(0, 40)}`);
            }
            if (items.length > 3) {
                console.log(`    ... and ${items.length - 3} more`);
            }
        }
    }

    // All transactions
    console.log('\n📝 ALL TRANSACTIONS:');
    console.log('-'.repeat(80));
    console.log('  Date       | Type | Amount            | Description');
    console.log('-'.repeat(80));
    
    for (const transaction of transactions) {
        const type = transaction.type === 'debit' ? 'DR' : 'CR';
        const amount = `${transaction.amount.toFixed(3)} ${accountInfo.currency || 'TND'}`.padStart(15);
        const desc = transaction.description.substring(0, 40);
        console.log(`  ${transaction.date} | ${type}   | ${amount} | ${desc}`);
    }
}

/**
 * Main function
 */
async function main() {
    const args = process.argv.slice(2);
    
    let inputFile = 'structured_output.json';
    let outputFile = null;

    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--help' || args[i] === '-h') {
            console.log(`
Usage: node parse_transactions_v2.js [input_file] [options]

Arguments:
  input_file              JSON file from extract_pdf_structured.js

Options:
  --output, -o <file>     Save parsed transactions to JSON file
  --help, -h              Show this help

Examples:
  node parse_transactions_v2.js structured_output.json
  node parse_transactions_v2.js structured_output.json -o analysis.json
            `);
            process.exit(0);
        } else if (args[i] === '--output' || args[i] === '-o') {
            outputFile = args[++i];
        } else if (!args[i].startsWith('-')) {
            inputFile = args[i];
        }
    }

    try {
        const data = JSON.parse(await fs.readFile(inputFile, 'utf-8'));
        
        // Extract account information
        const accountInfo = extractAccountInfo(data.pages || []);
        
        // Collect all lines from all pages
        const allLines = [];
        for (const page of data.pages || []) {
            allLines.push(...(page.lines || []));
        }
        
        // Parse transactions
        const transactions = parseTransactionsFromLines(allLines);
        
        if (transactions.length === 0) {
            console.log('⚠️  No transactions found');
            process.exit(1);
        }

        // Categorize and analyze
        const categories = categorizeTransactions(transactions);
        const stats = calculateStats(transactions, accountInfo);

        // Print report
        printReport(accountInfo, transactions, categories, stats);

        // Save to file if requested
        if (outputFile) {
            const output = {
                account_info: accountInfo,
                summary: stats,
                categories: Object.fromEntries(
                    Object.entries(categories).map(([key, value]) => [
                        key,
                        {
                            count: value.length,
                            total: value.reduce((sum, t) => sum + Math.abs(t.amount), 0),
                            transactions: value
                        }
                    ])
                ),
                all_transactions: transactions
            };
            
            await fs.writeFile(outputFile, JSON.stringify(output, null, 2), 'utf-8');
            console.log(`\n✅ Analysis saved to: ${outputFile}`);
        }

    } catch (error) {
        if (error.code === 'ENOENT') {
            console.error(`Error: File '${inputFile}' not found`);
            console.log('\nFirst run: node extract_pdf_structured.js zitouna.pdf -o structured_output.json');
        } else {
            console.error('Error:', error.message);
        }
        process.exit(1);
    }
}

if (require.main === module) {
    main().catch(error => {
        console.error('Fatal error:', error);
        process.exit(1);
    });
}

module.exports = { parseTransactionsFromLines, extractAccountInfo, categorizeTransactions, calculateStats };

