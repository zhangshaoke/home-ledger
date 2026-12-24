// Hold the actual import transaction open immediately after writing the ledger rows.
const ledger = require('../dist/ingest/ledger')
const { Imports } = require('../dist/ingest/imports')
const { connect } = require('../dist/database')
const applyStatements = ledger.applyStatements

ledger.applyStatements = async (...args) => {
  await applyStatements(...args)
  process.send('inside uncommitted transaction')
  await new Promise(() => {})
}

connect(process.env.DATABASE_URL)
  .then(db => new Imports(db, process.env.LEDGER_DATA_DIR)
    .upload('interrupted.csv', Buffer.from(process.env.SYNTHETIC_CSV, 'base64')))
  .catch(error => { console.error(error.message); process.exitCode = 1 })
