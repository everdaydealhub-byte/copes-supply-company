$ErrorActionPreference = 'Stop'
$poolerHost = 'aws-0-us-west-1.pooler.supabase.com'
$base = Join-Path $env:USERPROFILE 'Documents\Codex\2026-12-08\new-chat'
$psql = Join-Path $base 'cope-edb\pgsql\bin\psql.exe'
$node = Join-Path $base 'cope-staging-node.exe'
$connInfo = "host=$poolerHost port=5432 dbname=postgres user=postgres.bclnypsfhfmsgyoapjxt sslmode=require connect_timeout=15"
Write-Host 'STAGING ONLY: cope-webhook-staging (bclnypsfhfmsgyoapjxt). No production connection or database changes.'
try {
  $password = Read-Host 'Enter the STAGING database password, not the production password' -AsSecureString
  $env:PGPASSWORD = [System.Net.NetworkCredential]::new('', $password).Password
  & $psql --no-psqlrc --no-password --dbname=$connInfo --command='SELECT 1' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Staging connection failed; do not reset the password or run the production backup.' }
  Write-Host 'Staging session pooler connection verified.'
  $pass = Read-Host 'Enter a separate encrypted backup passphrase (at least 16 characters)' -AsSecureString
  $passText = [System.Net.NetworkCredential]::new('', $pass).Password
  if ($passText.Length -lt 16) { throw 'Backup passphrase is too short.' }
  $confirm = Read-Host 'Repeat backup passphrase' -AsSecureString
  if ($passText -cne [System.Net.NetworkCredential]::new('', $confirm).Password) { throw 'Passphrases do not match.' }
  $env:COPE_BACKUP_PASSPHRASE = $passText
  & $node (Join-Path $PSScriptRoot 'backup-staging-database.mjs') $poolerHost
  if ($LASTEXITCODE -ne 0) { throw 'Staging backup verification did not pass. Do not migrate.' }
  Write-Host 'STAGING BACKUP VERIFIED. Encrypted archive and local restore comparison passed.'
} finally {
  Remove-Item Env:PGPASSWORD, Env:COPE_BACKUP_PASSPHRASE -ErrorAction SilentlyContinue
  Remove-Variable password, pass, confirm, passText -ErrorAction SilentlyContinue
}
