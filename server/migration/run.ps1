# Legacy data migration: build the target database's schema, seed reference data, then load the legacy databases
# in order (CPD first: it owns the Mobis part master). See README.md.
#   .\run.ps1                                   # simulation: CPD + Kia Plaza, cutover 2026-06-05
#   .\run.ps1 -AllHistory                       # every customer and vehicle plus the transaction history
#   .\run.ps1 -Export                           # re-extract from the legacy databases first
#   .\run.ps1 -Sources "AutoEnhancer:A:A,QS"    # Kia Plaza only
#   .\run.ps1 -DataDir D:\migration-data        # exports kept outside the repo
# Each source is <database>:<home store>:<stock stores>. Branches keep the store codes of -CodesFrom (A = Kia Plaza, DH = CPD).
#
# Target: the simulation database danamotors_migration_sim on the local Postgres, dropped and rebuilt on every run.
# Any other database (go-live) needs -Target <url> -ConfirmTarget <its database name>: it is never dropped, and
# load.ts refuses it unless it is empty.
param(
  [string[]]$Sources = @("CPDAutoEnhancer:A:A,VG,CM", "AutoEnhancer:A:A,QS,AV,RV"),
  [string]$CodesFrom = "AutoEnhancer",
  [string]$Cutover = "2026-06-05",
  [switch]$Export,
  # Every customer and vehicle plus the transaction history (export.ps1 -AllHistory); load.ts loads hist\ when present.
  [switch]$AllHistory,
  # Where export.ps1 writes and load.ts reads the legacy exports. Real customer data: never inside git.
  [string]$DataDir = (Join-Path $PSScriptRoot "data"),
  [string]$Target = $(if ($env:MIGRATION_TARGET_URL) { $env:MIGRATION_TARGET_URL } else { "postgresql://postgres:postgres@localhost:5432/danamotors_migration_sim" }),
  # Required for any target other than the simulation database: its database name, typed again.
  [string]$ConfirmTarget = ""
)
$ErrorActionPreference = "Continue"
$here = $PSScriptRoot
$server = Resolve-Path (Join-Path $here "..")
$simDb = "danamotors_migration_sim"

$uri = [Uri]$Target
$dbName = $uri.AbsolutePath.TrimStart("/")
if (-not $dbName) { throw "The target URL names no database" }
$simulation = $dbName -eq $simDb
if (-not $simulation) {
  if ($ConfirmTarget -ne $dbName) { throw "Refusing to load into database '$dbName' on $($uri.Host): pass -ConfirmTarget $dbName to confirm it" }
  $env:MIGRATION_CONFIRM_TARGET = $dbName
} else {
  $env:MIGRATION_CONFIRM_TARGET = ""
}

$env:MIGRATION_ALL_HISTORY = if ($AllHistory) { "1" } else { "" }
$loadArgs = @($Cutover, $CodesFrom)
foreach ($src in $Sources) {
  $db, $homeStore, $stock = $src -split ":", 3
  $data = Join-Path $DataDir ("{0}_{1}" -f $db, $Cutover)
  if ($Export -or -not (Test-Path (Join-Path $data "meta.json"))) { & (Join-Path $here "export.ps1") -Database $db -Cutover $Cutover -AllHistory:$AllHistory -DataDir $DataDir }
  $loadArgs += @($data, $homeStore, $stock)
}

Push-Location $server
try {
  $env:TS_NODE_PROJECT = Join-Path $here "tsconfig.json"
  if ($simulation) {
    # Rebuilt from nothing on every run, through the server's own "postgres" maintenance database.
    $builder = New-Object UriBuilder $uri
    $builder.Path = "/postgres"
    $env:DATABASE_URL = $builder.Uri.AbsoluteUri
    node -e "const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();(async()=>{await p.`$executeRawUnsafe('DROP DATABASE IF EXISTS $simDb WITH (FORCE)');await p.`$executeRawUnsafe('CREATE DATABASE $simDb');await p.`$disconnect()})()"
    if ($LASTEXITCODE) { throw "Could not recreate $simDb" }
  }
  $env:DATABASE_URL = $Target
  $sw = [Diagnostics.Stopwatch]::StartNew()
  npx prisma migrate deploy | Select-Object -Last 1
  if ($LASTEXITCODE) { throw "Migrations failed" }
  npx ts-node --transpile-only (Join-Path $here "seed_reference.ts") 2>&1 | Select-Object -Last 3
  if ($LASTEXITCODE) { throw "Reference seed failed" }
  # Legacy's own history loads as it is: the whole-units rule (StockTransaction trigger) is off for the load's sessions.
  $setGuc = { param($sql) $env:GUC_SQL = $sql; node -e "const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();(async()=>{await p.`$executeRawUnsafe(process.env.GUC_SQL);await p.`$disconnect()})()" }
  & $setGuc "ALTER DATABASE `"$dbName`" SET app.legacy_load = 'on'"
  npx ts-node --transpile-only (Join-Path $here "load.ts") @loadArgs 2>&1 | ForEach-Object { "$_" } | Where-Object { $_ -notmatch "^\s*at |NativeCommandError|CategoryInfo|At line|~~~|RemoteException" }
  $loadFailed = $LASTEXITCODE
  # load.ts switches the audit-log and notification triggers back on itself; this covers a load killed part-way.
  npx ts-node --transpile-only (Join-Path $here "resume_triggers.ts") 2>&1 | Select-Object -Last 1
  & $setGuc "ALTER DATABASE `"$dbName`" RESET app.legacy_load"
  if ($loadFailed) { throw "Load failed" }
  "Total time: {0:n0} s" -f $sw.Elapsed.TotalSeconds
} finally {
  Pop-Location
}
