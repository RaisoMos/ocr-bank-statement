#!/usr/bin/env node
/**
 * Transaction Parser for Bank Statements
 * 
 * This script parses the extracted PDF data and identifies transactions
 */

const fs = require('fs').promises;

/**
 * Parse transactions from extracted text
 */
function parseTransactions(text) {
    const transactions = [];
    
    // Common patterns in Zitouna bank statements
    const patterns = [
        // Pattern: DD/MM/YYYY   DESCRIPTION   DD/MM/YYYY   -AMOUNT or AMOUNT
        /(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+(\d{2}\/\d{2}\/\d{4})\s+([-]?\d+[,\.]\d+)/g,
    ];

    for (const pattern of patterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
            const [_, date, description, valueDate, amount] = match;
            
            // Clean up the description
            const cleanDescription = description.trim().replace(/\s+/g, ' ');
            
            // Parse amount (handle both comma and dot as decimal separator)
            const amountValue = parseFloat(amount.replace(',', '.'));
            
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
function calculateStats(transactions) {
    const stats = {
        totalTransactions: transactions.length,
        totalDebits: 0,
        totalCredits: 0,
        debitCount: 0,
        creditCount: 0,
        averageDebit: 0,
        averageCredit: 0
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
    stats.netBalance = stats.totalCredits - stats.totalDebits;

    return stats;
}

/**
 * Print analysis report
 */
function printReport(transactions, categories, stats) {
    console.log('\n' + '='.repeat(80));
    console.log('BANK STATEMENT TRANSACTION ANALYSIS');
    console.log('='.repeat(80));

    // Statistics
    console.log('\n📊 STATISTICS:');
    console.log('-'.repeat(80));
    console.log(`  Total Transactions: ${stats.totalTransactions}`);
    console.log(`  Debits: ${stats.debitCount} transactions, ${stats.totalDebits.toFixed(3)} TND`);
    console.log(`  Credits: ${stats.creditCount} transactions, ${stats.totalCredits.toFixed(3)} TND`);
    console.log(`  Net Balance Change: ${stats.netBalance.toFixed(3)} TND`);
    console.log(`  Average Debit: ${stats.averageDebit.toFixed(3)} TND`);
    console.log(`  Average Credit: ${stats.averageCredit.toFixed(3)} TND`);

    // Category breakdown
    console.log('\n📁 CATEGORIES:');
    console.log('-'.repeat(80));
    
    for (const [category, items] of Object.entries(categories)) {
        if (items.length > 0) {
            const total = items.reduce((sum, t) => sum + Math.abs(t.amount), 0);
            console.log(`\n  ${category}: ${items.length} transactions, ${total.toFixed(3)} TND`);
            
            // Show first 3 transactions in each category
            const preview = items.slice(0, 3);
            for (const transaction of preview) {
                console.log(`    - ${transaction.date}: ${transaction.description.substring(0, 40)}... ${transaction.amount.toFixed(3)} TND`);
            }
            if (items.length > 3) {
                console.log(`    ... and ${items.length - 3} more`);
            }
        }
    }

    // All transactions
    console.log('\n📝 ALL TRANSACTIONS:');
    console.log('-'.repeat(80));
    console.log('  Date       | Type   | Amount          | Description');
    console.log('-'.repeat(80));
    
    for (const transaction of transactions) {
        const type = transaction.type === 'debit' ? 'DR' : 'CR';
        const amount = transaction.amount.toFixed(3).padStart(12);
        const desc = transaction.description.substring(0, 35);
        console.log(`  ${transaction.date} | ${type}     | ${amount} TND | ${desc}`);
    }
}

/**
 * Main function
 */
async function main() {
    const args = process.argv.slice(2);
    
    let inputFile = 'bank_data.json';
    let outputFile = null;

    // Parse arguments
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--help' || args[i] === '-h') {
            console.log(`
Usage: node parse_transactions.js [input_file] [options]

Arguments:
  input_file              JSON file from extract_pdf_info.js (default: bank_data.json)

Options:
  --output, -o <file>     Save parsed transactions to JSON file
  --help, -h              Show this help message

Examples:
  node parse_transactions.js
  node parse_transactions.js bank_data.json
  node parse_transactions.js bank_data.json -o transactions.json
            `);
            process.exit(0);
        } else if (args[i] === '--output' || args[i] === '-o') {
            outputFile = args[++i];
        } else if (!args[i].startsWith('-')) {
            inputFile = args[i];
        }
    }

    // Read the extracted data
    try {
        const data = JSON.parse(await fs.readFile(inputFile, 'utf-8'));
        
        // Combine all text from all pages
        const allText = data.text_content.map(p => p.text).join('\n');
        
        // Parse transactions
        const transactions = parseTransactions(allText);
        
        if (transactions.length === 0) {
            console.log('⚠️  No transactions found in the extracted data');
            console.log('The PDF may need manual parsing or a different pattern matcher');
            process.exit(1);
        }

        // Categorize and analyze
        const categories = categorizeTransactions(transactions);
        const stats = calculateStats(transactions);

        // Print report
        printReport(transactions, categories, stats);

        // Save to file if requested
        if (outputFile) {
            const output = {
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
            console.log(`\n✅ Parsed transactions saved to: ${outputFile}`);
        }

    } catch (error) {
        if (error.code === 'ENOENT') {
            console.error(`Error: File '${inputFile}' not found`);
            console.log('\nTip: First run extract_pdf_info.js to generate the JSON file:');
            console.log('  node extract_pdf_info.js zitouna.pdf -o bank_data.json');
        } else {
            console.error('Error:', error.message);
        }
        process.exit(1);
    }
}

// Run main function
if (require.main === module) {
    main().catch(error => {
        console.error('Fatal error:', error);
        process.exit(1);
    });
}

module.exports = { parseTransactions, categorizeTransactions, calculateStats };

