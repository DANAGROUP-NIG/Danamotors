# Legacy data migration, step 1: extract the rows a branch go-live needs from one legacy database, to <DataDir>\<db>_<cutover>\*.json
# (DataDir defaults to data\ beside this script, which git ignores: the exports are real customer data). See README.md.
# Read only: SELECT statements against a copy of the legacy database (ApplicationIntent=ReadOnly): LocalDB on this PC,
# or a SQL Server on another PC (LEGACY_SQL_SERVER / LEGACY_SQL_USER / LEGACY_SQL_PASSWORD in server\.env).
#   .\export.ps1 -Database AutoEnhancer -Cutover 2026-12-15
#   .\export.ps1 -Database CPDAutoEnhancer -Cutover 2026-12-15
# Run once per database; each export only reads its own database. load.ts joins them (transfers between
# databases are matched there: the sender's STNs against the receiver's SRNs).
# Cutover = the shared cutover date. Documents after it are left out; stock moved after it (a backup taken a few
# days later) is exported as late_movements so load.ts can roll the book stock back to the cutover.
# Customers and vehicles are kept if they were active in the $Years years before it; parts and vendors in full.
param(
  [string]$Database = "AutoEnhancer",
  [string]$Cutover = "2026-12-15",
  [int]$Years = 5,
  [int]$EstimateDays = 30,
  # Every open customer order (type C) is loaded; $OrderMonths only splits recent from older ones in the report.
  [int]$OrderMonths = 12,
  # The SQL Server holding the legacy database. Empty: LEGACY_SQL_SERVER (environment or server\.env), else LocalDB.
  [string]$Server = "",
  # Where the exports go. Real customer data: keep it out of git (data\ here is ignored).
  [string]$DataDir = (Join-Path $PSScriptRoot "data"),
  # All legacy data (user decision 2026-11-25): every customer and vehicle, and the transaction history
  # (data\<db>_<cutover>\hist\*_<year>.json). Without it, the go-live scope above (masters + open documents).
  [switch]$AllHistory,
  # Which history to (re-)export with -AllHistory: jobs (workshop), cs (counter sales + returns), receipts, purchases, transfers,
  # indents, cpos (closed customer orders), estimates (closed), adjustments (stock adjustment notes), cases (cases + packing lists),
  # challans (consumable issues + their returns), catalogue (the Mobis catalogue, FullpartList), rates (PartRateHistory), bins (PartBinHistory), yearend (frozen years' closing stock, PARTBAL opnstock/opnamt),
  # stocktakes (physical stock taking and stock audit: batches, counts, bin updates).
  [string[]]$History = @("jobs", "cs", "receipts", "purchases", "transfers", "indents", "cpos", "estimates", "adjustments", "cases", "challans", "catalogue", "rates", "bins", "yearend", "stocktakes")
)
if ($AllHistory) { $Years = 100 }
$ErrorActionPreference = "Stop"
$out = Join-Path $DataDir ("{0}_{1}" -f $Database, $Cutover)
New-Item -ItemType Directory -Force $out | Out-Null

# Where the legacy database is (README.md, "Where the legacy data comes from"): -Server, else LEGACY_SQL_SERVER from the
# environment or server\.env (git ignores it), else LocalDB on this PC. With LEGACY_SQL_USER it signs in with SQL
# Server authentication (a read-only login, never sa); the password comes from LEGACY_SQL_PASSWORD or a hidden prompt
# and is never written to the console, the exports or meta.json.
$dotEnv = @{}
$envFile = Join-Path $PSScriptRoot "..\.env"
if (Test-Path $envFile) {
  foreach ($line in Get-Content $envFile) {
    if ($line -match '^\s*(LEGACY_SQL_[A-Z_]+)\s*=\s*(.*?)\s*$') { $dotEnv[$Matches[1]] = $Matches[2].Trim('"', "'") }
  }
}
function LegacySetting($name) {
  $v = [Environment]::GetEnvironmentVariable($name)
  if ($v) { $v } else { $dotEnv[$name] }
}
if (-not $Server) { $Server = LegacySetting "LEGACY_SQL_SERVER" }
if (-not $Server) { $Server = "(localdb)\mssqllocaldb" }
# LocalDB is always Windows sign-in, so -Server "(localdb)\..." works with a remote login still in server\.env.
$sqlUser = if ($Server -like "(localdb)*") { "" } else { LegacySetting "LEGACY_SQL_USER" }

$csb = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
$csb["Data Source"] = $Server
$csb["Initial Catalog"] = $Database
$csb["ApplicationIntent"] = "ReadOnly"
if ($sqlUser) {
  $password = LegacySetting "LEGACY_SQL_PASSWORD"
  if (-not $password) {
    $secure = Read-Host "Password for SQL login '$sqlUser' on $Server" -AsSecureString
    $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
  }
  $csb["User ID"] = $sqlUser
  $csb["Password"] = $password
  $csb["TrustServerCertificate"] = $true
  # Another PC over the network: allow for a slower link than LocalDB.
  $csb["Connect Timeout"] = 30
  Remove-Variable password
} else {
  $csb["Integrated Security"] = $true
}
"Legacy source: $Database on $Server ($(if ($sqlUser) { "SQL login $sqlUser" } else { 'Windows sign-in' }))"
$conn = New-Object System.Data.SqlClient.SqlConnection $csb.ConnectionString
$csb.Clear()
$conn.Open()
# A backup that ends well before the cutover was taken for an older cutover: its "open at the cutover" documents and
# stock are really those of its last day. Warn rather than stop (a quiet branch can go days without a document).
$lc = $conn.CreateCommand(); $lc.CommandText = "SELECT OBJECT_ID('Job')"; $hasJob = $lc.ExecuteScalar() -isnot [DBNull]
$lc.CommandText = "SELECT CONVERT(char(10), MAX(d), 23) FROM (SELECT MAX(billdate) d FROM countersale WHERE billdate <= GETDATE()" + $(if ($hasJob) { " UNION ALL SELECT MAX(jobdate) FROM Job WHERE jobdate <= GETDATE()" } else { "" }) + ") x"
$lastDoc = $lc.ExecuteScalar()
if ($lastDoc -isnot [DBNull] -and ([datetime]$lastDoc).AddDays(14) -lt [datetime]$Cutover) {
  Write-Warning "$Database ends on $lastDoc, more than 14 days before the cutover $Cutover. Restore a newer backup, or pass -Cutover for this backup's date."
}
$since = ([datetime]$Cutover).AddYears(-$Years).AddDays(1)

function Export($name, $sql) {
  $cmd = $conn.CreateCommand()
  $cmd.CommandText = "SET NOCOUNT ON;`n" + $sql
  $cmd.CommandTimeout = 600
  [void]$cmd.Parameters.AddWithValue("@since", $since)
  [void]$cmd.Parameters.AddWithValue("@cutover", [datetime]$Cutover)
  [void]$cmd.Parameters.AddWithValue("@estsince", ([datetime]$Cutover).AddDays(-$EstimateDays + 1))
  [void]$cmd.Parameters.AddWithValue("@yearago", ([datetime]$Cutover).AddYears(-1).AddDays(1))
  [void]$cmd.Parameters.AddWithValue("@ordersince", ([datetime]$Cutover).AddMonths(-$OrderMonths).AddDays(1))
  $table = New-Object System.Data.DataTable
  (New-Object System.Data.SqlClient.SqlDataAdapter $cmd).Fill($table) | Out-Null
  $rows = foreach ($r in $table.Rows) {
    $o = [ordered]@{}
    foreach ($c in $table.Columns) {
      $v = $r[$c.ColumnName]
      if ($v -is [DBNull]) { $v = $null }
      elseif ($v -is [datetime]) { $v = $v.ToString("yyyy-MM-dd") }
      elseif ($v -is [string]) { $v = ($v -replace "[ \t\r\n]", " ").Trim() }
      $o[$c.ColumnName] = $v
    }
    [pscustomobject]$o
  }
  $json = if ($rows) { ConvertTo-Json @($rows) -Depth 3 -Compress } else { "[]" }
  [IO.File]::WriteAllText((Join-Path $out "$name.json"), $json, (New-Object Text.UTF8Encoding $false))
  "{0,-16} {1,7} rows" -f $name, $table.Rows.Count
}

# Open documents at the cutover:
#  - service bookings for the cutover day or later, not converted to a job (bookingstatus C) and not cancelled;
#  - estimates from the last $EstimateDays days with no job card and not cancelled.
$openBooking = "bookedfordate >= @cutover AND bookingdate < DATEADD(day, 1, @cutover) AND ISNULL(bookingstatus, '') <> 'C' AND CAST(ISNULL(cancelstatus, 0) AS nvarchar(5)) IN ('0', 'N', '')"
$openEstimate = "estimatedate >= @estsince AND estimatedate < DATEADD(day, 1, @cutover) AND ISNULL(job, '') = '' AND ISNULL(JobNo, '') = '' AND CAST(ISNULL(Cancelled, 0) AS nvarchar(5)) IN ('0', 'N', '')"
$clean = { param($col) "LTRIM(RTRIM(REPLACE(REPLACE($col, CHAR(9), ''), CHAR(160), '')))" }
# Customers in scope: a job card, counter sale or dispatch challan since @since, or an open booking (custtype I only:
# vendor codes reuse customer codes). Challan customers are the cost centres (KP associate vehicles, Allen 5, gensets…)
# that dispatch challans are issued to after go-live.
$inScope = @"
SELECT DISTINCT customer FROM Job WHERE custtype = 'I' AND jobdate >= @since AND jobdate < DATEADD(day, 1, @cutover)
UNION SELECT DISTINCT customer FROM countersale WHERE CustType = 'I' AND billdate >= @since AND billdate < DATEADD(day, 1, @cutover)
UNION SELECT DISTINCT customer FROM challanhead WHERE ISNULL(custtype, 'I') = 'I' AND challandate >= @since AND challandate < DATEADD(day, 1, @cutover)
UNION SELECT DISTINCT Customer FROM servbook WHERE ISNULL(CustType, 'I') = 'I' AND $openBooking
UNION SELECT DISTINCT customer FROM CUSTOMERORDERHEAD WHERE OrderType = 'C' AND status = 'A' AND ISNULL(custtype, 'I') = 'I' AND orderdate < DATEADD(day, 1, @cutover)
UNION SELECT DISTINCT customer FROM Job WHERE custtype = 'I' AND ISNULL(billno, '') = '' AND ISNULL(Cancelled, 0) = 0 AND jobdate < DATEADD(day, 1, @cutover)
UNION SELECT DISTINCT m.custcode FROM vehiclemaster m JOIN estimate e ON $(& $clean 'm.ChassisNO') = $(& $clean "COALESCE(NULLIF(e.chassisno, ''), e.chassis)") WHERE ISNULL(m.CustType, 'I') = 'I' AND $($openEstimate -replace '(\b)(estimatedate|job|JobNo|Cancelled)\b', '$1e.$2')
"@
# Vehicles in scope: a job card since @since, an open booking or an open estimate. Chassis numbers can carry tabs / CHAR(160).
$chassis = & $clean "ChassisNo"

Export "stores" "SELECT storelocation, description, ShortName shortname, BranchCode branchcode, withinsamepremises, city, state FROM storelocation"
# The four percentages are this database's own (doc/masters.md: PartCategoryBranchSetting per branch). Reorder / min /
# max level, reserve, reserve months and conversion factor hold the same default in every database: not exported.
Export "categories" "SELECT make, category, categorydesc, multiply, discountper, handlingper, DirectCostPer directcostper, OperationalCostPer operationalcostper FROM Category"
# Units of measure (unitmast): decimalallow = quantities of the unit may carry decimals (litres, kilograms).
Export "units" "SELECT uom, description, decimalallow FROM unitmast"
Export "parts" @"
SELECT make, part, partflag, partdesc, parttype, taxable, partcategory, taxcategory, uom, dlrrate, rtlrate, warrrate, WTYAPPLICABLE wty,
       basicrate, vehiclesystem, vehiclegroup, MOQ moq, MINQTY minqty, MAXQTY maxqty, REORDERQTY reorderqty, NSPDATE nspdate,
       NCADATE ncadate, blockreserve, UnderAMC underamc, ConversionFactor conversionfactor,
       partmodel, allmodelpart, topnparts, TOP350 top350, CONVERT(char(10), CreationDate, 23) created, UserId userid
FROM partmast
"@
# Alternate parts: AlterPart links a part to a "root". The links are undirected (pairs often point at each other) and
# legacy fn_Alterpart walks them to the whole family, every flag of every part in it. Self-links (part = root) carry
# nothing. alterpart09012019 / cpdaltprt09012019 are 2019 backup copies of this table, not read.
Export "alternates" "SELECT make, part, root FROM AlterPart WHERE part <> root"
# Stock moved after the cutover (counter sales, STNs, SRNs, MRNs dated later): load.ts adds issues back and takes
# receipts off, so the opening stock is the book stock at the cutover, not at the backup date.
$lateCs = "SELECT i.trantype, i.storelocation, i.make, i.part, i.partflag, i.bill doc, i.billdate docdate, i.qtyissued qty FROM csissue i JOIN countersale h ON h.trantype = i.trantype AND h.storelocation = i.storelocation AND h.bill = i.bill WHERE i.billdate >= DATEADD(day, 1, @cutover) AND ISNULL(h.cancel, 'N') <> 'Y'"
$lateMrn = "SELECT 'MRN', d.storelocation, d.make, d.part, d.partflag, d.mrn, d.mrndate, d.qtyreceived FROM mrndetail d WHERE d.mrndate >= DATEADD(day, 1, @cutover)"
Export "late_movements" "$lateCs UNION ALL $lateMrn"
# Known legacy fault (dana_projects\Fix_MRN_Storelocation_NBSP.sql, fixed on the live CPD server 2026-10-07): MRN lines
# saved with a hidden CHAR(160) in the store code never posted to PARTBAL. A backup taken before that fix still has
# them; load.ts adds them to stock exactly as the fix did (received − rejected, this financial year, up to the cutover).
# On a backup taken after the fix this returns nothing.
$nbspFix = "SELECT LTRIM(RTRIM(REPLACE(d.storelocation, NCHAR(160), ''))) storelocation, d.make, d.part, d.partflag, d.mrn, d.mrndate, d.qtyreceived - ISNULL(d.qtyrejected, 0) qty FROM mrndetail d WHERE d.storelocation LIKE '%' + NCHAR(160) + '%' AND d.mrndate >= DATEFROMPARTS(YEAR(@cutover), 1, 1) AND d.mrndate < DATEADD(day, 1, @cutover)"
Export "stock_corrections" $nbspFix
# Book stock at the backup: the current financial year's PARTBAL row per part per store location
# (also zero rows a late movement or a correction touches, which had stock at the cutover).
# Zero-stock rows with a bin are exported too (2026-12-17): legacy keeps a part's bin in its store whatever the stock
# (e.g. KP store A: 4,671 lines with stock, 25,642 more with a bin and none), and load.ts keeps those bins.
Export "stock" @"
SELECT b.storelocation, b.make, b.part, b.partflag, b.curstock, b.QtyBlocked qtyblocked, b.bincard, b.location,
       b.LastIssueDate lastissue, b.LastReceiptDate lastreceipt, p.dlrrate
FROM PARTBAL b LEFT JOIN partmast p ON p.make = b.make AND p.part = b.part AND p.partflag = b.partflag
WHERE b.fayear = (SELECT MAX(fayear) FROM PARTBAL) AND (b.curstock <> 0 OR NULLIF(LTRIM(RTRIM(b.location)), '') IS NOT NULL
  OR EXISTS (SELECT 1 FROM ($lateCs UNION ALL $lateMrn) l WHERE l.storelocation = b.storelocation AND l.part = b.part AND l.partflag = b.partflag)
  OR EXISTS (SELECT 1 FROM ($nbspFix) f WHERE f.storelocation = b.storelocation AND f.part = b.part AND f.partflag = b.partflag))
"@
$hc = $conn.CreateCommand(); $hc.CommandText = "SELECT OBJECT_ID('customerold')"; $hasOld = $hc.ExecuteScalar() -isnot [DBNull]
$oldCust = if ($AllHistory -and $hasOld) { @"
UNION ALL
-- Archived customers (customerold, Kia Plaza): kept only where an old job card or counter sale names a code that is
-- no longer in Customer, so that history keeps its customer. One row per code.
SELECT customer, salutation, custname, custnamefirst, custnamemiddle, custnamelast, organization, company, corporate, govt, owncomp, vip, block,
       street, city, district, state, zone, pincode, std, custphone1, custphone2, mobileno, offphone1, offphone2, fax, email, birthdate, annidate,
       contact, creditlimit, segment, comptype, NULL, fupday, fuptime, 1, userid, custcat
FROM (SELECT o.customer, o.salutation, o.CustName custname, o.custnamefirst, o.custnamemiddle, o.custnamelast, o.Organization organization,
             o.company, o.corporate, o.govt_vehicle govt, o.own_comp_vehicle owncomp, o.vip, o.block, o.street, o.city, o.district, o.state, o.Zone zone,
             o.pincode, o.std, o.custphone1, o.custphone2, o.mobileno, o.offphone1, o.offphone2, o.fax, o.email, o.birthdate, o.annidate,
             o.contact, o.CreditLimit creditlimit, o.Segment segment, o.comptype, o.PrefFUpDay fupday, o.PrefFUpTime fuptime,
             o.UserID userid, o.CustomerCategory custcat,
             ROW_NUMBER() OVER (PARTITION BY o.customer ORDER BY o.customer) rn
      FROM customerold o WHERE o.custtype = 'I'
        AND o.customer IN (SELECT customer FROM Job WHERE custtype = 'I' UNION SELECT customer FROM countersale WHERE CustType = 'I')
        AND NOT EXISTS (SELECT 1 FROM Customer c WHERE c.custtype = 'I' AND c.customer = o.customer)) x
WHERE rn = 1
"@ } else { "" }
Export "customers" @"
SELECT c.customer, c.salutation, c.CustName custname, c.custnamefirst, c.custnamemiddle, c.custnamelast, c.Organization organization,
       c.company, c.corporate, c.govt_vehicle govt, c.own_comp_vehicle owncomp, c.vip, c.block, c.street, c.city, c.district, c.state, c.Zone zone,
       c.pincode, c.std, c.custphone1, c.custphone2, c.mobileno, c.offphone1, c.offphone2, c.fax, c.email, c.birthdate, c.annidate,
       c.contact, c.CreditLimit creditlimit, c.Segment segment, c.comptype, c.TALLYPARTYCODE tallycode, c.PrefFUpDay fupday, c.PrefFUpTime fuptime, 0 archived,
       c.UserID userid, c.CustomerCategory custcat
FROM Customer c WHERE c.custtype = 'I' AND ($(if ($AllHistory) { "1 = 1" } else { "1 = 0" }) OR c.customer IN ($inScope))
$oldCust
"@
Export "vendors" @"
SELECT c.customer, c.CustName custname, c.custnamefirst, c.block, c.street, c.city, c.state, c.mobileno, c.custphone1, c.email,
       c.VendorType vendortype, c.MRNRatetype mrnratetype, c.LocalVendor localvendor, c.TALLYPARTYCODE tallycode
FROM Customer c WHERE c.custtype = 'V'
"@
# warrdays / warrMileage: the model's warranty (days from sale, km), loaded as our VehicleModel warranty policy.
Export "models" "SELECT make, Product product, model, modeldesc, modelshortdesc, warrdays, warrMileage warrkm FROM model"
# Workshop bays (job cards name one); baycategory S service, P PDI, D accidental.
Export "bays" "SELECT bay, baydesc, baycategory FROM BayMast"
# Legacy logins → employee codes, for who made each record (load.ts section 2c). Only these three columns: never the password.
Export "userheads" "SELECT UserID userid, UserName username, IsDeleted isdeleted FROM UserHead"
# One row per vehicle: vehicle master details + the customer and mileage of its latest job card before the cutover
# (or, for a vehicle known only from an open booking or estimate, the booking / estimate / vehicle master).
$estChassis = & $clean "COALESCE(NULLIF(chassisno, ''), chassis)"
# Latest vehiclemaster row per chassis: by the identity column where the database has one (CPDAutoEnhancer has none).
$hasId = $conn.CreateCommand(); $hasId.CommandText = "SELECT COL_LENGTH('vehiclemaster', 'ID')"
$vmLatest = if ($hasId.ExecuteScalar() -is [DBNull]) { "SaleDate DESC" } else { "ID DESC" }
Export "vehicles" @"
WITH scope AS (
  SELECT $chassis chassis FROM Job WHERE jobdate >= @since AND jobdate < DATEADD(day, 1, @cutover) AND ISNULL(ChassisNo, '') <> ''
  UNION SELECT $chassis FROM servbook WHERE $openBooking AND ISNULL(ChassisNo, '') <> ''
  UNION SELECT $estChassis FROM estimate WHERE $openEstimate AND ISNULL(COALESCE(NULLIF(chassisno, ''), chassis), '') <> ''
  $(if ($AllHistory) { "UNION SELECT $(& $clean 'ChassisNO') FROM vehiclemaster WHERE ISNULL(ChassisNO, '') <> ''" })
),
-- Latest row per cleaned chassis in each source, each table read once (chassis keys are dirty, so no index helps).
jl AS (SELECT *, $chassis k, ROW_NUMBER() OVER (PARTITION BY $chassis ORDER BY jobdate DESC, job DESC) rn FROM Job WHERE jobdate < DATEADD(day, 1, @cutover)),
bl AS (SELECT *, $chassis k, ROW_NUMBER() OVER (PARTITION BY $chassis ORDER BY bookingdate DESC) rn FROM servbook),
el AS (SELECT *, $estChassis k, ROW_NUMBER() OVER (PARTITION BY $estChassis ORDER BY estimatedate DESC) rn FROM estimate),
vl AS (SELECT *, $(& $clean 'ChassisNO') k, ROW_NUMBER() OVER (PARTITION BY $(& $clean 'ChassisNO') ORDER BY $vmLatest) rn FROM vehiclemaster)
SELECT s.chassis, COALESCE(j.RegistrationNo, b.RegistrationNo, e.RegistrationNo, v.RegistrationNo) regno,
       COALESCE(j.customer, b.Customer, v.custcode) lastcustomer, COALESCE(j.custtype, b.CustType, v.CustType, 'I') custtype,
       COALESCE(j.make, b.make, e.make, v.make) make, COALESCE(j.model, b.model, e.model, v.model) model, COALESCE(j.Variant, b.Variant, e.Variant, v.Variant) variant,
       COALESCE(j.Mileage, b.mileage, e.mileage) mileage, COALESCE(j.jobdate, b.bookingdate, e.estimatedate) lastjob,
       j.saledealer, j.purchasedate, v.custcode mastercustomer, v.COLOR color, v.Assembly1 engineno, v.Keyno keyno, v.SaleDate saledate,
       v.invno, v.invdate, v.SaleAmount saleamount, v.PDIDone pdidone, v.PDIDate pdidate, v.manufacturingyear mfgyear, v.Manufacturingmonth mfgmonth,
       v.BatteryMake batterymake, v.batteryno, v.theft, v.UserID userid
FROM scope s
LEFT JOIN jl j ON j.k = s.chassis AND j.rn = 1
LEFT JOIN bl b ON b.k = s.chassis AND b.rn = 1
LEFT JOIN el e ON e.k = s.chassis AND e.rn = 1
LEFT JOIN vl v ON v.k = s.chassis AND v.rn = 1
WHERE s.chassis <> ''
"@
Export "bookings" @"
SELECT booking, bookingdate, bookedfordate, CONVERT(varchar(5), bookedfortime, 108) bookedhm, $chassis chassis, RegistrationNo regno, Customer customer, CustType custtype,
       service, complaint, mileage, estimate, estpartamount, estlaboramount, EstOilAmount estoilamount, acfitted, UserID userid
FROM servbook WHERE $openBooking
"@
Export "estimates" @"
SELECT estimate, estimatedate, $estChassis chassis, RegistrationNo regno, model, service, mileage, booking, spareamt, laboramt, OilAmt oilamt,
       servicechrg, sparetotal, labortotal, estnetamt, sparediscamt, labordiscamt, RoundOff roundoff, taxform, Remarks remarks, UserID userid
FROM estimate WHERE $openEstimate
"@
Export "estimate_parts" @"
SELECT p.estimate, $(& $clean 'p.part') part, p.partflag, p.quantityreq qty, p.retailrate, p.dealerrate FROM estimateparts p JOIN estimate e ON e.estimate = p.estimate
WHERE $($openEstimate -replace '(\b)(estimatedate|job|JobNo|Cancelled)\b', '$1e.$2')
"@
Export "estimate_labour" @"
SELECT l.estimate, l.labour, l.hoursreq hours, l.labouramt amount, lm.description FROM estimatelabour l JOIN estimate e ON e.estimate = l.estimate
OUTER APPLY (SELECT TOP 1 labdesc description FROM labourhead x WHERE x.labour = l.labour) lm
WHERE $($openEstimate -replace '(\b)(estimatedate|job|JobNo|Cancelled)\b', '$1e.$2')
"@
Export "estimate_complaints" @"
SELECT t.estimate, t.trouble, t.troubledesc, t.PartAmount partamount, t.LabourAmount labouramount, t.oilamount FROM estimatetrouble t JOIN estimate e ON e.estimate = t.estimate
WHERE $($openEstimate -replace '(\b)(estimatedate|job|JobNo|Cancelled)\b', '$1e.$2')
"@
# Staff: every employee (2026-12-14: job cards, open and history, name their advisor, mechanic and delivery advisor, so
# all staff load, leavers included). active = no leaving date before the cutover, and named on a job card or labour line
# in the last year (or joined in it); a database with no job cards at all (CPD has no workshop) has nothing to test
# activity against: everyone with no leaving date is active. load.ts lists the rest that have no leaving date.
Export "designations" "SELECT designation, description, shortdescription, heirarchy, containsgroup, department, CanReceiveVehicle canreceive, CanDeliverVehicle candeliver FROM designation"
Export "employees" @"
SELECT e.employee, e.name, e.designation, e.department, e.emptype, e.empgroup, e.majororminor, e.block, e.street, e.city, e.district, e.state, e.pin, e.phone,
       e.empjoindate, e.empleftdate, e.dateofbirth, e.qualification, e.Blood_Group bloodgroup, e.experience, e.UserID userid,
       CASE WHEN (e.empleftdate IS NULL OR e.empleftdate > @cutover) AND (
  NOT EXISTS (SELECT 1 FROM Job)
  OR e.empjoindate >= @yearago
  OR EXISTS (SELECT 1 FROM Job j WHERE j.jobdate >= @yearago AND j.jobdate < DATEADD(day, 1, @cutover) AND e.employee IN (j.supervisoratt, j.mainmechanic, j.supervisordel))
  OR EXISTS (SELECT 1 FROM joblabordetail d JOIN jobbill b ON b.bill = d.bill AND b.trantype = d.trantype
             WHERE b.billdate >= @yearago AND b.billdate < DATEADD(day, 1, @cutover) AND e.employee IN (d.mechanic, d.mechanic2, d.mechanic3))) THEN 1 ELSE 0 END active
FROM Employee e
"@
# Stock transfers in the year to the cutover: this database's STNs out (countersale trantype M; customer = the
# receiving store's code in this database) and SRNs in (trantype R; customer = the sending store's code).
# load.ts matches each STN to the receiving database's SRNs (the SRN remarks carry the STN number, typed by hand).
Export "stns_out" @"
SELECT h.storelocation, h.bill, h.billdate, h.customer, h.billamount, h.cancel, h.Remarks remarks, h.UserID userid, h.ModeofTransport transport, i.part, i.partflag, i.qtyissued, i.dealerrate, i.retailrate,
       $(& $clean 'i.partordered') partordered, i.partflagordered flagordered,
       h.taxform, h.ratetype, h.RoundOff roundoff, CONVERT(char(19), h.TRANTIME, 120) entered, h.gatepass, h.GrNo grno,
       i.OrderNo orderno, i.OrderType ordertype, i.discountper disc
FROM countersale h JOIN csissue i ON i.trantype = h.trantype AND i.storelocation = h.storelocation AND i.bill = h.bill
WHERE h.trantype = 'M' AND h.billdate >= @yearago AND h.billdate < DATEADD(day, 1, @cutover)
"@
Export "srns_in" @"
SELECT storelocation, bill, billdate, customer, billamount, cancel, Remarks remarks, UserID userid, UPDWXlsFileName xlsfile FROM countersale
WHERE trantype = 'R' AND billdate >= @yearago AND billdate < DATEADD(day, 1, @cutover)
"@
# SRN lines, to match an SRN whose remarks don't name the STN on its parts and quantities (receipts are often valued
# at a different rate from the STN, so the amount alone does not match).
Export "srn_lines" @"
SELECT i.storelocation, i.bill, i.part, i.partflag, i.qtyissued qty FROM csissue i JOIN countersale h ON h.trantype = i.trantype AND h.storelocation = i.storelocation AND h.bill = i.bill
WHERE h.trantype = 'R' AND h.billdate >= @yearago AND h.billdate < DATEADD(day, 1, @cutover)
"@
# Customer orders (CPO, OrderType C) still active at the cutover with a line not fully billed or cancelled.
# All of them, with every line; load.ts loads every one (the migration is a replica). inwindow only marks those
# placed in the last $OrderMonths months, for the report.
$openOrder = @"
h.OrderType = 'C' AND h.status = 'A' AND h.orderdate < DATEADD(day, 1, @cutover) AND EXISTS (SELECT 1 FROM customerorderdetail x
  WHERE x.storelocation = h.storelocation AND x.orderid = h.orderid AND x.Ordertype = h.OrderType AND x.Status = 'A' AND x.qtyordered - ISNULL(x.qtydelivered, 0) - ISNULL(x.cancelledQty, 0) > 0)
"@
Export "customer_orders" @"
SELECT h.storelocation, h.orderid, h.orderdate, h.customer, h.custtype, h.referenceno, h.CustomerRefDate customerrefdate, h.validdate, h.remarks, h.Amount amount,
       h.UserID userid, CASE WHEN h.orderdate >= @ordersince THEN 1 ELSE 0 END inwindow
FROM CUSTOMERORDERHEAD h WHERE $openOrder
"@
Export "customer_order_lines" @"
SELECT d.storelocation, d.orderid, d.part, d.partflag, d.qtyordered, d.qtydelivered, d.cancelledQty cancelledqty, d.QtyPicked qtypicked, d.retailrate, d.Status status,
       d.CancelDate canceldate, d.CancelRemark cancelremark, d.CancelBy cancelby
FROM customerorderdetail d JOIN CUSTOMERORDERHEAD h ON h.storelocation = d.storelocation AND h.orderid = d.orderid AND h.OrderType = d.Ordertype WHERE $openOrder
"@
# Material in transit (Mobis and other import invoices): every active MIT with a line not received, i.e. with no
# MRN at all (in transit) or received short. load.ts loads the in-transit ones and lists the rest.
$openMit = @"
h.STATUS = 'A' AND h.TRANSITDATE < DATEADD(day, 1, @cutover) AND EXISTS (SELECT 1 FROM MATERIALINTRANSITDETAIL x WHERE x.TRANSITDOCNO = h.TRANSITDOCNO AND x.STORELOCATION = h.STORELOCATION AND x.STATUS = 'A'
  AND (ISNULL(x.MRNNo, '') = '' OR ISNULL(x.RCVDQTY, 0) + ISNULL(x.DMGDQTY, 0) < x.INVQTY))
"@
Export "mits" @"
SELECT h.TRANSITDOCNO mit, h.TRANSITDATE transitdate, COALESCE(h.VENDORCODE, h.VEDORCODE) vendor, h.INVOICENO invoice, h.INVOICEDATE invoicedate, h.STORELOCATION storelocation,
       h.conversionfactor conversion, h.TotalCases cases, h.DispatchMode dispatchmode, h.PhysicalyRecDate physicaldate, h.REMARKS remarks, h.USERNAME userid,
       h.AgentName agent, h.WayBillNo waybill, CONVERT(char(19), h.CREATIONDATE, 120) created,
       CASE WHEN EXISTS (SELECT 1 FROM MATERIALINTRANSITDETAIL x WHERE x.TRANSITDOCNO = h.TRANSITDOCNO AND x.STORELOCATION = h.STORELOCATION AND ISNULL(x.MRNNo, '') <> '') THEN 1 ELSE 0 END hasmrn
FROM MATERIALINTRANSITHEAD h WHERE $openMit
"@
Export "mit_lines" @"
SELECT d.TRANSITDOCNO mit, d.CASENO caseno, d.PARTNO part, d.PARTFLAG partflag, d.INVQTY qty, d.RATE rate, d.AMOUNTEXTENDED amount, d.[INT] intref, d.WEIGHT weight, d.HSCODE hscode,
       d.ORDERNO orderno, d.LI li, d.ORDERQTY orderqty, d.RCVDQTY rcvd, d.DMGDQTY dmgd, d.MRNNo mrn, d.Newpart newpart, CONVERT(char(10), d.HHDCTOPCDT, 23) hhback, d.STORELOCATION store
FROM MATERIALINTRANSITDETAIL d JOIN MATERIALINTRANSITHEAD h ON h.TRANSITDOCNO = d.TRANSITDOCNO AND h.STORELOCATION = d.STORELOCATION WHERE d.STATUS = 'A' AND $openMit
"@
# Job cards still open at the cutover: not billed, not cancelled.
Export "open_jobs" @"
SELECT trantype, job, jobdate, CONVERT(varchar(5), jobtime, 108) jobhm, CONVERT(varchar(5), vehicleready, 108) readyhm, service, customer, custtype, $chassis chassis, RegistrationNo regno, Mileage mileage, promisedt, CONVERT(varchar(5), promisetime, 108) promisehm,
       supervisoratt, mainmechanic, supervisordel, bay, empgroup, COALESCE(NULLIF(LTRIM(RTRIM(EstimateNo)), ''), NULLIF(LTRIM(RTRIM(estimate)), '')) est, vehicleready, estpartamt, estlabamt, EstOilAmt estoilamt, acfitted, RepeatJob repeatjob, UserID userid, work1 remarks, booking
FROM Job WHERE ISNULL(billno, '') = '' AND ISNULL(Cancelled, 0) = 0 AND jobdate < DATEADD(day, 1, @cutover)
"@
Export "open_job_complaints" @"
SELECT t.trantype, t.job, t.trouble, t.troubledesc, t.partamount, t.labouramount, t.OilAmount oilamount
FROM jobtrouble t JOIN Job j ON j.trantype = t.trantype AND j.job = t.job
WHERE ISNULL(j.billno, '') = '' AND ISNULL(j.Cancelled, 0) = 0 AND j.jobdate < DATEADD(day, 1, @cutover)
"@
# Reconciliation figures straight from legacy, to compare with what loads.
Export "legacy_totals" @"
SELECT 'stock_lines' k, b.storelocation s, COUNT(*) n, SUM(b.curstock) q, SUM(b.curstock * ISNULL(p.dlrrate, 0)) v
FROM PARTBAL b LEFT JOIN partmast p ON p.make = b.make AND p.part = b.part AND p.partflag = b.partflag
WHERE b.fayear = (SELECT MAX(fayear) FROM PARTBAL) AND b.curstock <> 0 GROUP BY b.storelocation
UNION ALL SELECT 'partmast', NULL, COUNT(*), NULL, NULL FROM partmast
UNION ALL SELECT 'customers_all', NULL, COUNT(*), NULL, NULL FROM Customer WHERE custtype = 'I'
UNION ALL SELECT 'vendors_all', NULL, COUNT(*), NULL, NULL FROM Customer WHERE custtype = 'V'
UNION ALL SELECT 'vehicles_all', NULL, COUNT(*), NULL, NULL FROM vehiclemaster
UNION ALL SELECT 'last_job', CONVERT(varchar(10), MAX(jobdate), 23), NULL, NULL, NULL FROM Job
UNION ALL SELECT 'last_countersale', CONVERT(varchar(10), MAX(billdate), 23), NULL, NULL, NULL FROM countersale
UNION ALL SELECT 'last_mrn', CONVERT(varchar(10), MAX(mrndate), 23), NULL, NULL, NULL FROM mrnhead
UNION ALL SELECT 'parts_created_after_cutover', NULL, COUNT(*), NULL, NULL FROM partmast WHERE CreationDate >= DATEADD(day, 1, @cutover)
UNION ALL SELECT 'orders_after_cutover', NULL, COUNT(*), NULL, NULL FROM CUSTOMERORDERHEAD WHERE OrderType = 'C' AND orderdate >= DATEADD(day, 1, @cutover)
UNION ALL SELECT 'partybalance_fy', MAX(FaYear), COUNT(*), NULL, SUM(curclbal) FROM PartyBalance WHERE partytype = 'I' AND FaYear = (SELECT MAX(FaYear) FROM PartyBalance)
"@

# ── Transaction history (-AllHistory) ──
# Large tables: SQL Server writes the JSON (FOR JSON), one file per table per year of the job / document date, so
# neither this script nor load.ts holds a whole table. Child rows go in their parent document's year.
# FOR JSON needs SQL Server 2016 (version 13). On an older server (e.g. a 2012 server on another PC) the rows are
# streamed and written here in the same shape: an array of flat objects, NULLs kept.
$forJson = [int]($conn.ServerVersion.Split(".")[0]) -ge 13
if (-not $forJson) {
  "SQL Server $($conn.ServerVersion) has no FOR JSON: history files are written by this script (slower)"
  Add-Type -ReferencedAssemblies System.Data, System.Xml -TypeDefinition @"
using System; using System.Data; using System.Globalization; using System.IO; using System.Text;
public static class LegacyJsonWriter {
  static void Str(TextWriter w, string s) {
    w.Write('"');
    foreach (char c in s) {
      switch (c) {
        case '"': w.Write("\\\""); break;
        case '\\': w.Write("\\\\"); break;
        case '\n': w.Write("\\n"); break;
        case '\r': w.Write("\\r"); break;
        case '\t': w.Write("\\t"); break;
        case '\b': w.Write("\\b"); break;
        case '\f': w.Write("\\f"); break;
        default: if (c < ' ') w.Write("\\u" + ((int)c).ToString("x4")); else w.Write(c); break;
      }
    }
    w.Write('"');
  }
  public static void Write(IDataReader r, TextWriter w) {
    var inv = CultureInfo.InvariantCulture;
    int n = r.FieldCount; var names = new string[n]; var types = new string[n];
    for (int i = 0; i < n; i++) { names[i] = r.GetName(i); types[i] = r.GetDataTypeName(i).ToLowerInvariant(); }
    w.Write('['); bool first = true;
    while (r.Read()) {
      if (!first) w.Write(','); first = false; w.Write('{');
      for (int i = 0; i < n; i++) {
        if (i > 0) w.Write(','); Str(w, names[i]); w.Write(':');
        if (r.IsDBNull(i)) { w.Write("null"); continue; }
        object v = r.GetValue(i);
        if (v is string) Str(w, (string)v);
        else if (v is bool) w.Write((bool)v ? "true" : "false");
        else if (v is DateTime) {
          var d = (DateTime)v;
          Str(w, types[i] == "date" ? d.ToString("yyyy-MM-dd", inv) : d.ToString(d.Millisecond != 0 ? "yyyy-MM-ddTHH:mm:ss.fff" : "yyyy-MM-ddTHH:mm:ss", inv));
        }
        else if (v is decimal) w.Write(((decimal)v).ToString(inv));
        else if (v is double) w.Write(((double)v).ToString("R", inv));
        else if (v is float) w.Write(((float)v).ToString("R", inv));
        else if (v is byte[]) Str(w, Convert.ToBase64String((byte[])v));
        else if (v is IConvertible && !(v is char)) w.Write(Convert.ToString(v, inv));
        else Str(w, Convert.ToString(v, inv));
      }
      w.Write('}');
    }
    w.Write(']');
  }
}
"@
}
function ExportJson($file, $sql) {
  $cmd = $conn.CreateCommand()
  $cmd.CommandText = if ($forJson) { "SET NOCOUNT ON;`n$sql FOR JSON PATH, INCLUDE_NULL_VALUES" } else { "SET NOCOUNT ON;`n$sql" }
  $cmd.CommandTimeout = 1800
  [void]$cmd.Parameters.AddWithValue("@cutover", [datetime]$Cutover)
  [void]$cmd.Parameters.AddWithValue("@estsince", ([datetime]$Cutover).AddDays(-$EstimateDays + 1))
  $r = $cmd.ExecuteReader()
  $w = New-Object IO.StreamWriter($file, $false, (New-Object Text.UTF8Encoding $false))
  if ($forJson) {
    $any = $false
    while ($r.Read()) { $w.Write($r.GetString(0)); $any = $true }
    if (-not $any) { $w.Write("[]") }
  } else {
    [LegacyJsonWriter]::Write($r, $w)
  }
  $w.Close(); $r.Close()
}
if ($AllHistory) {
  $hist = Join-Path $out "hist"
  New-Item -ItemType Directory -Force $hist | Out-Null
  $last = ([datetime]$Cutover).Year
  $bit = { param($col) "CASE WHEN ISNULL($col, 0) = 0 THEN 0 ELSE 1 END" }
  $d = { param($col) "CONVERT(char(10), $col, 23)" }
  if ($History -contains "jobs") {
  foreach ($f in "jobs", "troubles", "parts", "labour", "bills") { Get-ChildItem $hist -Filter "$($f)_*.json" | Remove-Item }
  $c = $conn.CreateCommand(); $c.CommandText = "SELECT YEAR(MIN(jobdate)) FROM Job"; $first = $c.ExecuteScalar()
  if ($first -isnot [DBNull]) {
    foreach ($y in $first..$last) {
      $inYear = "j.jobdate >= '$y-01-01' AND j.jobdate < '$($y + 1)-01-01' AND j.jobdate < DATEADD(day, 1, @cutover)"
      ExportJson (Join-Path $hist "jobs_$y.json") @"
SELECT j.trantype t, j.job, $(& $d 'j.jobdate') jobdate, CONVERT(varchar(5), j.jobtime, 108) jobhm, CONVERT(varchar(5), j.promisetime, 108) promisehm,
       CONVERT(varchar(5), j.vehicleready, 108) readyhm, CONVERT(varchar(5), j.deliverytime, 108) delhm, j.service, $(& $clean 'j.ChassisNo') chassis, j.RegistrationNo regno, j.Mileage mileage,
       j.customer, j.custtype, $(& $d 'j.promisedt') promisedt, j.supervisoratt advisor, j.mainmechanic mechanic, j.supervisordel deladvisor, j.bay, j.empgroup team, COALESCE(NULLIF(LTRIM(RTRIM(j.EstimateNo)), ''), NULLIF(LTRIM(RTRIM(j.estimate)), '')) est, $(& $d 'j.vehicleready') ready,
       $(& $d 'j.billdt') billdt, j.gatepass, j.servicecharge, $(& $d 'j.deliverydate') delivered, $(& $bit 'j.JobInHouse') inhouse,
       $(& $bit 'j.Jobcomplete') complete, $(& $bit 'j.RepeatJob') rep, $(& $bit 'j.Cancelled') cancelled, j.acfitted, j.booking, j.UserID userid, j.work1 remarks
FROM Job j WHERE $inYear
"@
      ExportJson (Join-Path $hist "troubles_$y.json") @"
SELECT t.trantype t, t.job, t.trouble, t.troubledesc, t.partamount, t.labouramount, t.OilAmount oil
FROM jobtrouble t JOIN Job j ON j.trantype = t.trantype AND j.job = t.job WHERE $inYear
"@
      ExportJson (Join-Path $hist "parts_$y.json") @"
SELECT h.trantype t, h.job, h.storelocation store, h.series, h.requisition, $(& $d 'd.requisitiondt') dt, $(& $d 'h.requisitiondt') hdt, CONVERT(char(19), h.TRANTIME, 120) entered, h.mechanic, h.PickingListNo picklist, d.warranty, $(& $clean 'd.part') part, d.partflag,
       d.qtyissued, d.qtyreturned, d.retailrate, d.dealerrate, d.cashinv, d.bill, d.billtype,
       CASE WHEN ISNULL(d.Cancelled, 0) = 1 OR ISNULL(h.Cancelled, 0) = 1 THEN 1 ELSE 0 END cancelled, $(& $bit 'h.Cancelled') hcancel, h.UserID userid,
       d.qtyrequired, d.warrantyrate, d.approvalpercent, d.customerpercent, d.taxpercentage
FROM requisitionpartdetail d
JOIN requisitionpartheader h ON h.trantype = d.trantype AND h.storelocation = d.storelocation AND h.series = d.series AND h.requisition = d.requisition
JOIN Job j ON j.trantype = h.trantype AND j.job = h.job WHERE $inYear
"@
      ExportJson (Join-Path $hist "labour_$y.json") @"
SELECT h.trantype t, h.job, h.labourslip, $(& $d 'h.labourslipdate') dt, d.labour, d.hourscharged, d.labouramount, d.warranty, d.warrantylabouramount,
       d.mechanic, d.cashinv, d.bill, d.billtype, $(& $bit 'h.Cancelled') cancelled, h.UserID userid
FROM joblabordetail d JOIN joblaborhead h ON h.trantype = d.trantype AND h.labourslip = d.labourslip
JOIN Job j ON j.trantype = h.trantype AND j.job = h.job WHERE $inYear
"@
      ExportJson (Join-Path $hist "bills_$y.json") @"
SELECT b.trantype t, b.job, b.cashinv, b.bill, b.billtype, $(& $d 'b.billdate') billdate, b.billamount, b.outstandingamt, $(& $bit 'b.cancelled') cancelled,
       b.CancelRemark cancelremark, b.RoundOff roundoff, b.ServTaxAmt servtax, b.labordiscount, b.UserID userid,
       (SELECT SUM(f.taxamount) FROM jobfatax f WHERE f.TranType = b.trantype AND f.cashinv = b.cashinv AND f.bill = b.bill AND f.billtype = b.billtype) fatax
FROM jobbill b JOIN Job j ON j.trantype = b.trantype AND j.job = b.job WHERE $inYear AND b.billdate < DATEADD(day, 1, @cutover)
"@
      "  history $y"
    }
  }
  # Job part returns (load.ts section 15): every return on a job opened before the cutover, its own date and entry time;
  # the loader matches each to its requisition line (requisition + part) and leaves out cancelled returns.
  ExportJson (Join-Path $hist "job_returns.json") @"
SELECT d.trantype t, d.storelocation store, d.series, d.reqreturn, $(& $d 'd.reqreturndt') dt, CONVERT(char(19), h.TRANTIME, 120) entered,
       d.requisition, $(& $clean 'd.part') part, d.partflag, d.qtyreturn, d.retailrate, h.UserID userid, $(& $bit 'h.Cancelled') cancelled
FROM requisitionreturndetail d
JOIN requisitionreturnheader h ON h.trantype = d.trantype AND h.storelocation = d.storelocation AND h.series = d.series AND h.reqreturn = d.reqreturn
WHERE EXISTS (SELECT 1 FROM requisitionpartheader q JOIN Job j ON j.trantype = q.trantype AND j.job = q.job
              WHERE q.trantype = d.trantype AND q.storelocation = d.storelocation AND q.series = d.series AND q.requisition = d.requisition
                AND j.jobdate < DATEADD(day, 1, @cutover))
"@
  # Repeat jobs (legacy repeat): the earlier job each repeat names, the mechanic of that job, reason codes 1-6
  # (WorkshopMaster REPEAT_REASON 0-6; 0 = not a repeat) and the reviewer's remarks. Loaded as RepeatJob records.
  ExportJson (Join-Path $hist "repeats.json") @"
SELECT r.trantype t, r.job, r.prevtrantype prevt, r.previousjob prevjob, r.prevmech, r.repeatreason1 r1, r.repeatreason2 r2, r.repeatreason3 r3,
       r.repeatreason4 r4, r.repeatreason5 r5, r.repeatreason6 r6, r.repeatremarks remarks, r.UserID userid
FROM [repeat] r JOIN Job j ON j.trantype = r.trantype AND j.job = r.job WHERE j.jobdate < DATEADD(day, 1, @cutover)
"@
  # Service bookings before the cutover (the open ones are exported with the masters): converted (C), cancelled, or
  # neither (the customer did not come). Loaded as appointment history; a converted one links to its job card.
  ExportJson (Join-Path $hist "bookings_hist.json") @"
SELECT booking, $(& $d 'bookingdate') bookingdate, $(& $d 'bookedfordate') bookedfordate, CONVERT(varchar(5), bookedfortime, 108) bookedhm, $chassis chassis,
       RegistrationNo regno, Customer customer, CustType custtype, service, mileage, acfitted, bookingstatus, CASE WHEN CAST(ISNULL(cancelstatus, 0) AS nvarchar(5)) IN ('0', 'N', '') THEN 0 ELSE 1 END cancelled,
       trantype t, job, UserID userid
FROM servbook WHERE bookingdate < DATEADD(day, 1, @cutover) AND NOT ($openBooking)
"@
  "  repeats and booking history"
  }

  # Counter sales (countersale type C; M and R are STNs out and SRNs in, exported with the transfers), their lines,
  # and sale returns (csrethead / csretdetail, few: one file each).
  if ($History -contains "cs") {
    Get-ChildItem $hist -Filter "cs*.json" | Remove-Item
    $c = $conn.CreateCommand(); $c.CommandText = "SELECT YEAR(MIN(billdate)) FROM countersale WHERE trantype = 'C'"; $first = $c.ExecuteScalar()
    $sKey = "i.trantype = s.trantype AND i.storelocation = s.storelocation AND i.cashinv = s.cashinv AND i.bill = s.bill"
    if ($first -isnot [DBNull]) {
      foreach ($y in $first..$last) {
        $inYear = "s.trantype = 'C' AND s.billdate >= '$y-01-01' AND s.billdate < '$($y + 1)-01-01' AND s.billdate < DATEADD(day, 1, @cutover)"
        ExportJson (Join-Path $hist "cs_$y.json") @"
SELECT s.storelocation store, s.cashinv, s.bill, $(& $d 's.billdate') billdate, s.customer, s.CustType custtype, s.salesexecutive, s.taxform, s.gatepass,
       s.billamount, s.outstandingamt, s.RoundOff roundoff, s.CashDiscAmt cashdisc, s.CashDiscPer cashdiscper, s.creditcardno cardref, CASE WHEN s.cancel = 'Y' THEN 1 ELSE 0 END cancelled, s.CancelRemark cancelremark,
       s.customerorder, s.JobNo jobno, s.Remarks remarks, s.GrNo grno, $(& $d 's.GRDate') grdate, s.NoOfCases cases, s.Transporter transporter,
       s.ModeofTransport transport, s.UserID userid, CONVERT(char(19), s.TRANTIME, 120) entered,
       (SELECT SUM(f.taxamount) FROM csfatax f WHERE f.trantype = s.trantype AND f.storelocation = s.storelocation AND f.cashinv = s.cashinv AND f.bill = s.bill) fatax
FROM countersale s WHERE $inYear
"@
        ExportJson (Join-Path $hist "csl_$y.json") @"
SELECT i.storelocation store, i.cashinv, i.bill, $(& $clean 'i.part') part, i.partflag, i.qtyissued, i.qtyreturned, i.dealerrate, i.retailrate,
       i.taxper, i.discountper, i.handlingper, i.CashDiscPer cashdiscper, i.FinalRate finalrate, i.OrderNo orderno,
       -- The part the customer order asked for, where a substitute was billed (CPD 960 lines; table 31 review 2026-12-23).
       $(& $clean 'i.partordered') partordered, i.partflagordered partflagordered
FROM csissue i JOIN countersale s ON $sKey WHERE $inYear
"@
        "  counter sales $y"
      }
    }
    ExportJson (Join-Path $hist "csr_returns.json") @"
SELECT h.storelocation store, h.billreturn, $(& $d 'h.billreturndt') dt, h.bill, h.cashinv, h.cashinvbill, h.Amount amount, h.RoundOff roundoff,
       $(& $bit 'h.fullreturn') fullreturn, h.UserID userid, CONVERT(char(19), h.TRANTIME, 120) entered,
       -- The return's own breakdown (CsRetFaTax; table 34 review): Amount = sale - trade discount - cash discount + handling + VAT + round-off.
       f.sale, f.tradedisc, f.cashdisc, f.handling, f.vat
FROM csrethead h LEFT JOIN (SELECT storelocation, cashinv, billreturn, SUM(saleamount) sale, SUM(discountamount) tradedisc, SUM(cashdiscamount) cashdisc,
       SUM(handlingcharge) handling, SUM(taxamount) vat FROM CsRetFaTax GROUP BY storelocation, cashinv, billreturn) f
  ON f.storelocation = h.storelocation AND f.cashinv = h.cashinv AND f.billreturn = h.billreturn
WHERE h.billreturndt < DATEADD(day, 1, @cutover)
"@
    ExportJson (Join-Path $hist "csr_lines.json") @"
SELECT d.storelocation store, d.billreturn, d.cashinv, $(& $clean 'd.part') part, d.partflag, d.qtyreturned, d.retailrate, d.TaxPer taxper,
       d.DiscountPer discountper, d.HandlingPer handlingper, d.Amount amount
FROM csretdetail d JOIN csrethead h ON h.storelocation = d.storelocation AND h.billreturn = d.billreturn AND h.cashinv = d.cashinv
WHERE h.billreturndt < DATEADD(day, 1, @cutover)
"@
  }

  # Receipts (rechead). Legacy keeps no bill allocation (recbill is empty; every receipt is an advance and the bill
  # is named only in the remarks), so there are no allocation rows to export.
  if ($History -contains "receipts") {
    Get-ChildItem $hist -Filter "rc_*.json" | Remove-Item
    $c = $conn.CreateCommand(); $c.CommandText = "SELECT YEAR(MIN(recdt)) FROM rechead"; $first = $c.ExecuteScalar()
    if ($first -isnot [DBNull]) {
      foreach ($y in $first..$last) {
        ExportJson (Join-Path $hist "rc_$y.json") @"
SELECT r.recno, r.TranType t, $(& $d 'r.recdt') recdt, r.customer, r.custtype, r.paymode, r.chqdraftno cheque, $(& $d 'r.ddchqdate') chequedate, r.bank,
       r.totalreceiptamt amount, r.advance, r.reccatg, r.rectype, r.remarks, r.Narration narration, r.Financer financer, $(& $bit 'r.Cancelled') cancelled, r.Userid userid
FROM rechead r WHERE r.recdt >= '$y-01-01' AND r.recdt < '$($y + 1)-01-01' AND r.recdt < DATEADD(day, 1, @cutover)
"@
        "  receipts $y"
      }
    }
  }

  # Purchases: MRNs (mrnhead / mrndetail; qtyreceived includes the rejected quantity), MITs (CPD: MATERIALINTRANSIT*,
  # MRNNo on the line names the MRN that received it), and MRN returns to the vendor (MrnRetHead / MrnRetDetail).
  if ($History -contains "purchases") {
    Get-ChildItem $hist -Filter "p_*.json" | Remove-Item
    $before = "< DATEADD(day, 1, @cutover)"
    ExportJson (Join-Path $hist "p_mrn.json") @"
SELECT h.storelocation store, h.mrn, h.mrnref, $(& $d 'h.mrndate') mrndate, h.vendorcode vendor, h.vendorinvoice invoice, $(& $d 'h.vendorinvoicedate') invoicedate,
       h.formtype, h.mrntype, h.mrntotalamt total, h.taxamount tax, h.discountamount discount, h.RoundOff roundoff, h.conversionfactor conversion, h.Status status,
       h.purchaseorder po, h.jobno, h.UserID userid, h.pplrefno ppl,
       -- Table 25 review (2026-12-22): entry time (TRANTIME, every MRN), invoice type (C = cash, KP 859 in 2005-09),
       -- header charges (cash discount KP 466 / CPD 3, handling CPD 1), and the name of a vendor code that is not a
       -- vendor in legacy (KP: 1 MRN names customer I0000087).
       CONVERT(char(19), h.TRANTIME, 120) entered, h.vendorinvoicetype invtype, h.cashdiscountamount cashdisc, h.handlingcharges handling, ox.custname othername
FROM mrnhead h LEFT JOIN (SELECT customer, MIN(CustName) custname FROM Customer WHERE custtype <> 'V' GROUP BY customer) ox ON ox.customer = h.vendorcode
WHERE h.mrndate $before
"@
    ExportJson (Join-Path $hist "p_mrn_lines.json") @"
SELECT $(& $clean 'd.storelocation') store, d.mrn, $(& $clean 'd.part') part, d.partflag, d.qtyinvoiced, d.qtyreceived, d.qtyrejected, d.QtyReturned qtyreturned, d.rate, d.ActRate actrate,
       d.discountamount discount, d.taxper, d.taxamount tax,
       -- Table 26 review (2026-12-22): line discount %, cash discount and handling (kept in the line remarks).
       d.discountper discper, d.cashdiscountamount cashdisc, d.handlingamount handling
FROM mrndetail d JOIN mrnhead h ON h.storelocation = $(& $clean 'd.storelocation') AND h.mrn = d.mrn WHERE h.mrndate $before
"@
    # MRN corrections (table 27 review, 2026-12-22): legacy has no MRN edit table. Its activity log (UserActivity, plus
    # UserActivityHistory where "Move User Activity Log" put older rows) keeps each insert, update and delete of an MRN
    # header or line with the row before and after; a correction deletes the lines and inserts the new set. Only recent
    # months survive (LocalDB copies: KP from Dec 2025, CPD Jan 2026). load.ts turns them into MaterialReceiptNoteEdit rows.
    ExportJson (Join-Path $hist "p_mrn_activity.json") @"
SELECT CONVERT(char(19), a.[Date], 120) dt, LTRIM(RTRIM(a.Code)) code, a.[Table] tbl, a.UserActivity act, a.Fields fields, a.OldValue oldv,
       a.NewValue newv, LTRIM(RTRIM(a.UserID)) userid
FROM (SELECT [Date], Code, [Table], UserActivity, Fields, OldValue, NewValue, UserID FROM UserActivity
      UNION ALL SELECT [Date], Code, [Table], UserActivity, Fields, OldValue, NewValue, UserID FROM UserActivityHistory) a
WHERE a.[Table] IN ('MrnHead', 'MrnDetail') AND a.[Date] $before
"@
    ExportJson (Join-Path $hist "p_mits.json") @"
SELECT h.TRANSITDOCNO mit, $(& $d 'h.TRANSITDATE') transitdate, COALESCE(h.VENDORCODE, h.VEDORCODE) vendor, h.INVOICENO invoice, $(& $d 'h.INVOICEDATE') invoicedate,
       h.STORELOCATION store, h.conversionfactor conversion, h.TotalCases cases, $(& $d 'h.PhysicalyRecDate') physicaldate, h.REMARKS remarks, h.STATUS status,
       h.CancelRemark cancelremark, h.USERNAME userid, h.DispatchMode dispatchmode, h.AgentName agent, h.WayBillNo waybill,
       CONVERT(char(19), h.CREATIONDATE, 120) created, CONVERT(char(19), h.MODDELDATE, 120) moddel,
       -- Legacy S/E approval of the receipt (employee code, when): CPD 21 MITs, 2011-2012 (table 25 review).
       h.SEApprovedBy seby, CONVERT(char(19), h.APPROVALDATETIME, 120) seat
FROM MATERIALINTRANSITHEAD h WHERE h.TRANSITDATE $before
"@
    ExportJson (Join-Path $hist "p_mit_lines.json") @"
SELECT d.TRANSITDOCNO mit, d.CASENO caseno, $(& $clean 'd.PARTNO') part, d.PARTFLAG partflag, d.INVQTY qty, d.RATE rate, d.AMOUNTEXTENDED amount, d.[INT] intref,
       d.WEIGHT weight, d.HSCODE hscode, d.ORDERNO orderno, d.LI li, d.ORDERQTY orderqty, d.RCVDQTY rcvd, d.DMGDQTY dmgd, d.MRNNo mrn, d.STATUS status, d.Newpart newpart, d.USERNAME username,
       LTRIM(RTRIM(d.Oldlocation)) oldbin, LTRIM(RTRIM(d.Newlocation)) newbin, CONVERT(char(19), d.HHDCTOPCDT, 120) binup, CONVERT(char(19), d.PickDate, 120) binpick, d.UploadBy uploadby, d.STORELOCATION store
FROM MATERIALINTRANSITDETAIL d JOIN MATERIALINTRANSITHEAD h ON h.TRANSITDOCNO = d.TRANSITDOCNO AND h.STORELOCATION = d.STORELOCATION WHERE h.TRANSITDATE $before
"@
    ExportJson (Join-Path $hist "p_ret.json") @"
SELECT h.StoreLocation store, h.MrnReturn ret, $(& $d 'h.MrnReturnDate') retdate, h.Mrn mrn, h.VendorCode vendor, h.FormType formtype, h.TaxAmount tax,
       h.MrnRetTotalAmt total, h.Roundoff roundoff, h.Status status, h.UserID userid,
       -- Entry time (TRANTIME, every return; table 28 review 2026-12-23).
       CONVERT(char(19), h.TRANTIME, 120) entered
FROM MrnRetHead h WHERE h.MrnReturnDate $before
"@
    ExportJson (Join-Path $hist "p_ret_lines.json") @"
SELECT $(& $clean 'd.StoreLocation') store, d.MrnReturn ret, d.Mrn mrn, $(& $clean 'd.Part') part, d.PartFlag partflag, d.QtyReturned qty, d.Rate rate, d.ActRate actrate,
       d.TaxPer taxper, d.TaxAmount tax
FROM MrnRetDetail d JOIN MrnRetHead h ON h.StoreLocation = $(& $clean 'd.StoreLocation') AND h.MrnReturn = d.MrnReturn WHERE h.MrnReturnDate $before
"@
    # Legacy purchase orders to vendors (orderhead / orderdetail; table 30 review 2026-12-23, user: load them as approved
    # purchase requests). KP 14 POs 2004-2009, CPD 1 (2013); 20 KP lines of 2003 orders have no header.
    ExportJson (Join-Path $hist "p_po.json") @"
SELECT LTRIM(RTRIM(h.storelocation)) store, LTRIM(RTRIM(h.purchaseorder)) po, $(& $d 'h.orderdate') orderdate, h.vendor vendor, h.ordertype ordertype,
       h.OrderStatus status, h.orderamount amount, h.DestnConsgn destn, h.SpRemarks remarks,
       h.ChassisNo chassis, h.Model model, h.UserID userid
FROM orderhead h WHERE h.orderdate $before
"@
    ExportJson (Join-Path $hist "p_po_lines.json") @"
SELECT LTRIM(RTRIM(d.storelocation)) store, LTRIM(RTRIM(d.orderno)) po, $(& $clean 'd.part') part, d.partflag partflag, d.quantityordered qty,
       d.qtyoutstanding outstanding, d.rate rate, d.UserID userid
FROM orderdetail d LEFT JOIN orderhead h ON LTRIM(RTRIM(h.storelocation)) = LTRIM(RTRIM(d.storelocation)) AND LTRIM(RTRIM(h.purchaseorder)) = LTRIM(RTRIM(d.orderno))
WHERE h.purchaseorder IS NULL OR h.orderdate $before
"@
    "  purchases"
  }

  # Transfers: STNs out (countersale M; customer = the receiving store) and SRNs in (R; customer = the sending store),
  # with their lines. load.ts matches each SRN to its STN across the databases.
  if ($History -contains "transfers") {
    Get-ChildItem $hist -Filter "t_*.json" | Remove-Item
    foreach ($tt in "M", "R") {
      $name = if ($tt -eq "M") { "stn" } else { "srn" }
      ExportJson (Join-Path $hist "t_$name.json") @"
SELECT h.storelocation store, h.bill, $(& $d 'h.billdate') billdate, $(& $clean 'h.customer') customer, h.billamount, CASE WHEN h.cancel = 'Y' THEN 1 ELSE 0 END cancelled,
       h.CancelRemark cancelremark, h.Remarks remarks, h.taxform, h.ModeofTransport transport, h.UserID userid,
       h.ratetype, h.RoundOff roundoff, CONVERT(char(19), h.TRANTIME, 120) entered, h.gatepass, h.GrNo grno, h.UPDWXlsFileName xlsfile,
       fa.tax
FROM countersale h
  -- Header tax (csfatax; SRNs: KP 2, CPD 3 with tax, 2010-2019). The STN's own VAT comes from its tax form (stnVat).
  LEFT JOIN (SELECT storelocation, bill, SUM(taxamount) tax FROM csfatax WHERE trantype = '$tt' GROUP BY storelocation, bill) fa
    ON fa.storelocation = h.storelocation AND fa.bill = h.bill
WHERE h.trantype = '$tt' AND h.billdate < DATEADD(day, 1, @cutover)
"@
      ExportJson (Join-Path $hist "t_$($name)_lines.json") @"
SELECT i.storelocation store, i.bill, $(& $d 'h.billdate') billdate, $(& $clean 'i.part') part, i.partflag, i.qtyissued qty, i.dealerrate, i.retailrate, i.taxper,
       i.OrderNo orderno, i.OrderType ordertype, $(& $clean 'i.partordered') partordered, i.partflagordered flagordered, i.discountper disc,
       -- SRNs: the quantity expected (qtyrequired); short where more than was received (KP 175, CPD 23 lines). Table 26 review.
       i.qtyrequired qtyreq
FROM csissue i JOIN countersale h ON h.trantype = i.trantype AND h.storelocation = i.storelocation AND h.bill = i.bill
WHERE h.trantype = '$tt' AND h.billdate < DATEADD(day, 1, @cutover)
  -- A few numbers were used twice at one store (KP 2005-06, CPD 2010): there the line's own date says which bill it is on.
  AND (i.billdate = h.billdate OR NOT EXISTS (SELECT 1 FROM countersale h2 WHERE h2.trantype = h.trantype AND h2.storelocation = h.storelocation
       AND h2.bill = h.bill AND h2.billdate <> h.billdate))
"@
    }
    # Legacy S/E approvals of branch receipts (old BIT screen, branchInTransithead; KP 47 in 2011): the SRN each names,
    # who approved (employee code) and when. load.ts sets the SRN's shortage approval from them (table 25 review).
    ExportJson (Join-Path $hist "t_srn_approvals.json") @"
SELECT h.STORELOCATION store, h.SRNNO srn, h.seapprovedby seby, CONVERT(char(19), h.APPROVALDATETIME, 120) seat
FROM branchInTransithead h WHERE LTRIM(RTRIM(ISNULL(h.seapprovedby, ''))) <> '' AND h.TRANSITDATE < DATEADD(day, 1, @cutover)
"@
    # SRN corrections from the activity log, as for MRNs (p_mrn_activity; table 27 review): header and line rows of
    # "Stock Receipt from Branches" (code R,store,I,bill). Very few: KP 1 remarks change and 2 re-saved SRNs.
    ExportJson (Join-Path $hist "t_srn_activity.json") @"
SELECT CONVERT(char(19), a.[Date], 120) dt, LTRIM(RTRIM(a.Code)) code, a.[Table] tbl, a.UserActivity act, a.Fields fields, a.OldValue oldv,
       a.NewValue newv, LTRIM(RTRIM(a.UserID)) userid
FROM (SELECT TransName, [Date], Code, [Table], UserActivity, Fields, OldValue, NewValue, UserID FROM UserActivity
      UNION ALL SELECT TransName, [Date], Code, [Table], UserActivity, Fields, OldValue, NewValue, UserID FROM UserActivityHistory) a
WHERE a.TransName = 'Stock Receipt from Branches' AND a.[Table] IN ('CounterSale', 'CSIssue') AND a.[Date] < DATEADD(day, 1, @cutover)
"@
    # STN edits (CSSTNEditLog; C rows are counter sales). One row per changed line, or one for the header.
    ExportJson (Join-Path $hist "t_stn_edits.json") @"
SELECT $(& $clean 'e.Storelocation') store, e.TransactionNo bill, $(& $d 'e.EditDate') + ' ' + CONVERT(char(8), e.EditTime, 108) edited, e.UserId userid,
       $(& $clean 'e.Part') part, e.Partflag partflag, e.OldIssQty oldqty, e.NewIssQty newqty, e.TaxformOld tfold, e.TaxformNew tfnew,
       e.ModeofTransportOld modeold, e.ModeofTransportNew modenew, e.RemarksOld remold, e.RemarksNew remnew
FROM CSSTNEditLog e WHERE e.Trantype = 'M' AND e.EditDate < DATEADD(day, 1, @cutover)
"@
    "  transfers"
  }

  # Indents: CUSTOMERORDERHEAD / BranchIndentDetail. OrderType I = an indent this database supplies (customer = the
  # requesting store); B = an indent this database's branch sent (customer = the supplying store). load.ts loads every
  # I order and only the B orders no I order answers (INDENTRECNO on the I line = the B order id).
  if ($History -contains "indents") {
    Get-ChildItem $hist -Filter "i_*.json" | Remove-Item
    ExportJson (Join-Path $hist "i_heads.json") @"
SELECT $(& $clean 'h.storelocation') store, h.orderid, h.OrderType t, $(& $d 'h.orderdate') orderdate, $(& $clean 'h.customer') customer, h.status, h.remarks,
       $(& $d 'h.closedate') closedate, h.Amount amount, h.CancelRemark cancelremark, h.UserID userid, $(& $bit 'h.Cancelled') cancelled, h.UPDWXlsFileName xlsfile
FROM CUSTOMERORDERHEAD h WHERE h.OrderType IN ('I', 'B') AND h.orderdate < DATEADD(day, 1, @cutover)
"@
    ExportJson (Join-Path $hist "i_lines.json") @"
SELECT $(& $clean 'd.storelocation') store, d.orderid, d.Ordertype t, $(& $clean 'd.part') part, d.partflag, d.UrgentQty urgent, d.Qty qty, d.QtySupplied supplied,
       d.BackOrdQty backorder, d.cancelledQty cancelled, d.Rate rate, d.CurrStock currstock, d.VIN vin, d.Registrationno regno, d.Model model, d.Jobno jobno,
       $(& $d 'd.JobDate') jobdate, d.STNno stn, d.STATUS status, d.AuthorisedBy authorisedby, $(& $d 'd.ApprovalDate') approvaldate, d.INDENTRECNO indentrecno,
       d.CancelBy cancelby, $(& $d 'd.CancelDate') canceldate, d.CancelRemark cancelremark
FROM BranchIndentDetail d JOIN CUSTOMERORDERHEAD h ON h.storelocation = d.storelocation AND h.orderid = d.orderid AND h.OrderType = d.Ordertype
WHERE h.OrderType IN ('I', 'B') AND h.orderdate < DATEADD(day, 1, @cutover)
"@
    # Picking tickets of indents (TICKETHEAD / TICKETDETAIL, TicketFor I; key store + ticket + TicketFor), each with the
    # handheld job that made it (hhdcdownloadhead: download = started, upload = done, Picker = employee code).
    ExportJson (Join-Path $hist "i_pick_heads.json") @"
WITH j AS (SELECT x.StoreLocation, x.TicketNo, x.DownloadNo, x.DownloadDate, x.DownloadBy, x.Picker, x.UploadDt, x.UploadedBy,
       ROW_NUMBER() OVER (PARTITION BY x.StoreLocation, x.TicketNo ORDER BY CASE WHEN x.CancelledDt IS NULL THEN 0 ELSE 1 END, x.UploadDt DESC) rn
       FROM hhdcdownloadhead x WHERE x.TicketFor = 'I' AND x.TicketNo IS NOT NULL)
SELECT $(& $clean 'h.storelocation') store, h.ticket, $(& $d 'h.ticketdate') ticketdate, h.bill, CASE WHEN h.cancel = 'Y' THEN 1 ELSE 0 END cancelled,
       h.CANCELREMARK cancelremark, h.UserID userid, j.DownloadNo downloadno, CONVERT(char(19), j.DownloadDate, 120) downloaded, j.DownloadBy downloadby,
       j.Picker picker, CONVERT(char(19), j.UploadDt, 120) uploaded, j.UploadedBy uploadedby
FROM TICKETHEAD h LEFT JOIN j ON j.rn = 1 AND j.StoreLocation = h.storelocation AND j.TicketNo = h.ticket
WHERE h.TicketFor = 'I' AND h.ticketdate < DATEADD(day, 1, @cutover)
"@
    # allotted: the handheld job line's QtyAllotted (the stock legacy allotted to the pick, capped at the quantity asked).
    ExportJson (Join-Path $hist "i_pick_lines.json") @"
WITH a AS (SELECT StoreLocation, TicketNo, LTRIM(RTRIM(DocNo)) docno, Part, PartFlag, SUM(QtyAllotted) allotted
           FROM hhdcdownloaddetail WHERE TicketFor = 'I' AND TicketNo IS NOT NULL GROUP BY StoreLocation, TicketNo, LTRIM(RTRIM(DocNo)), Part, PartFlag)
SELECT $(& $clean 'd.storelocation') store, d.ticket, $(& $clean 'd.part') part, d.partflag, LTRIM(RTRIM(d.orderNo)) orderno, d.ordertype,
       $(& $clean 'd.partordered') partordered, d.partflagordered flagordered, d.qtyrequired, d.QtyIssued qtyissued, LTRIM(RTRIM(d.bincardNo)) bin, a.allotted
FROM TICKETDETAIL d JOIN TICKETHEAD h ON h.storelocation = d.storelocation AND h.ticket = d.ticket AND h.TicketFor = d.TicketFor
LEFT JOIN a ON a.StoreLocation = d.storelocation AND a.TicketNo = d.ticket AND a.docno = LTRIM(RTRIM(d.orderNo)) AND a.Part = d.part AND a.PartFlag = d.partflag
WHERE d.TicketFor = 'I' AND h.ticketdate < DATEADD(day, 1, @cutover)
"@
    # Picking tickets for a branch from before legacy had indents (TicketFor B: KP 2004-2010, ABJ 2006; the first indent of
    # any kind is March 2011). No order number; the STN is the ticket's bill, or the STN that names the ticket. load.ts
    # generates a stand-in indent for each, labelled as generated (user 2026-12-22).
    ExportJson (Join-Path $hist "i_pickb_heads.json") @"
WITH s AS (SELECT c.storelocation, c.Ticket, MIN(c.bill) bill FROM countersale c WHERE c.trantype = 'M' AND NULLIF(LTRIM(RTRIM(c.Ticket)), '') IS NOT NULL
           GROUP BY c.storelocation, c.Ticket)
SELECT $(& $clean 'h.storelocation') store, h.ticket, $(& $d 'h.ticketdate') ticketdate, $(& $clean 'h.customer') customer,
       COALESCE(NULLIF(LTRIM(RTRIM(h.bill)), ''), s.bill) bill, CASE WHEN h.cancel = 'Y' THEN 1 ELSE 0 END cancelled, h.CANCELREMARK cancelremark,
       h.UserID userid, h.ticketamount amount, h.RateType ratetype
FROM TICKETHEAD h LEFT JOIN s ON s.storelocation = h.storelocation AND s.Ticket = h.ticket
WHERE h.TicketFor = 'B' AND h.ticketdate < DATEADD(day, 1, @cutover)
"@
    ExportJson (Join-Path $hist "i_pickb_lines.json") @"
SELECT $(& $clean 'd.storelocation') store, d.ticket, $(& $clean 'd.part') part, d.partflag, $(& $clean 'd.partordered') partordered,
       d.partflagordered flagordered, d.qtyrequired, d.QtyIssued qtyissued, LTRIM(RTRIM(d.bincardNo)) bin, d.dealerrate rate, d.retailrate retail
FROM TICKETDETAIL d JOIN TICKETHEAD h ON h.storelocation = d.storelocation AND h.ticket = d.ticket AND h.TicketFor = d.TicketFor
WHERE d.TicketFor = 'B' AND h.ticketdate < DATEADD(day, 1, @cutover)
"@
    # Handheld picking jobs still open at the cutover (downloaded, never uploaded or cancelled): listed, not loaded.
    # Indent (BI) and CPO jobs alike (table 53 review): legacy reserves nothing for either; CPO lines load unpicked.
    ExportJson (Join-Path $hist "i_pick_open.json") @"
SELECT $(& $clean 'h.StoreLocation') store, h.DownloadType type, h.DownloadNo downloadno, CONVERT(char(19), h.DownloadDate, 120) downloaded, h.DownloadBy downloadby, h.Picker picker,
       h.TotItems items, h.TotQty qty,
       STUFF((SELECT DISTINCT ', ' + LTRIM(RTRIM(x.DocNo)) FROM hhdcdownloaddetail x WHERE x.DownloadNo = h.DownloadNo
              AND ISNULL(LTRIM(RTRIM(x.StoreLocation)), '') IN (LTRIM(RTRIM(h.StoreLocation)), '') AND ISNULL(LTRIM(RTRIM(x.TicketFor)), '') IN (h.TicketFor, '')
              FOR XML PATH('')), 1, 2, '') orders
FROM hhdcdownloadhead h WHERE h.TicketFor IN ('I', 'C') AND h.UploadDt IS NULL AND h.CancelledDt IS NULL AND h.DownloadDate < DATEADD(day, 1, @cutover)
"@
    "  indents"
  }

  # Customer orders (CPO, OrderType C) that section 12 does not load as open: executed, cancelled, or active with
  # nothing left to bill.
  if ($History -contains "cpos") {
    Get-ChildItem $hist -Filter "c_*.json" | Remove-Item
    $closedOrder = "h.OrderType = 'C' AND h.orderdate < DATEADD(day, 1, @cutover) AND NOT ($openOrder)"
    ExportJson (Join-Path $hist "c_heads.json") @"
SELECT $(& $clean 'h.storelocation') store, h.orderid, $(& $d 'h.orderdate') orderdate, h.customer, h.custtype, h.referenceno, $(& $d 'h.CustomerRefDate') customerrefdate,
       $(& $d 'h.validdate') validdate, $(& $d 'h.closedate') closedate, h.status, h.remarks, h.CancelRemark cancelremark, h.Amount amount, h.UserID userid
FROM CUSTOMERORDERHEAD h WHERE $closedOrder
"@
    ExportJson (Join-Path $hist "c_lines.json") @"
SELECT $(& $clean 'd.storelocation') store, d.orderid, $(& $clean 'd.part') part, d.partflag, d.qtyordered, d.qtydelivered, d.cancelledQty cancelledqty, d.retailrate,
       d.Status status, $(& $d 'd.CancelDate') canceldate, d.CancelRemark cancelremark, d.CancelBy cancelby
FROM customerorderdetail d JOIN CUSTOMERORDERHEAD h ON h.storelocation = d.storelocation AND h.orderid = d.orderid AND h.OrderType = d.Ordertype WHERE $closedOrder
"@
    "  customer orders"
  }

  # Estimates that section 11 does not load as open: converted to a job, cancelled, or older than the window.
  if ($History -contains "estimates") {
    Get-ChildItem $hist -Filter "e_*.json" | Remove-Item
    $closedEst = "e.estimatedate < DATEADD(day, 1, @cutover) AND NOT ($($openEstimate -replace '(\b)(estimatedate|job|JobNo|Cancelled)\b', '$1e.$2'))"
    $c = $conn.CreateCommand(); $c.CommandText = "SELECT OBJECT_ID('estimate')"; $hasEst = $c.ExecuteScalar() -isnot [DBNull]
    if ($hasEst) {
      $cmdE = $conn.CreateCommand(); $cmdE.CommandText = "SELECT COUNT(*) FROM estimate"; $nEst = $cmdE.ExecuteScalar()
    }
    if ($hasEst -and $nEst -gt 0) {
      $estSql = @"
SELECT e.estimate, $(& $d 'e.estimatedate') estimatedate, $($estChassis -replace '\b(chassisno|chassis)\b', 'e.$1') chassis, e.RegistrationNo regno, e.service,
       COALESCE(NULLIF(e.job, ''), NULLIF(e.JobNo, '')) job, CAST(ISNULL(e.Cancelled, 0) AS nvarchar(5)) cancelled, e.sparetotal, e.labortotal, e.estnetamt, e.Remarks remarks, e.UserID userid,
       e.servicechrg, e.sparediscamt, e.labordiscamt, e.RoundOff roundoff, e.taxform
FROM estimate e WHERE $closedEst
"@
      ExportJson (Join-Path $hist "e_est.json") $estSql
      ExportJson (Join-Path $hist "e_parts.json") @"
SELECT p.estimate, $(& $clean 'p.part') part, p.partflag, p.quantityreq qty, p.retailrate FROM estimateparts p JOIN estimate e ON e.estimate = p.estimate WHERE $closedEst
"@
      ExportJson (Join-Path $hist "e_labour.json") @"
SELECT l.estimate, l.labour, l.labouramt amount, lm.description FROM estimatelabour l JOIN estimate e ON e.estimate = l.estimate
OUTER APPLY (SELECT TOP 1 labdesc description FROM labourhead x WHERE x.labour = l.labour) lm WHERE $closedEst
"@
      ExportJson (Join-Path $hist "e_troubles.json") @"
SELECT t.estimate, t.trouble, t.troubledesc FROM estimatetrouble t JOIN estimate e ON e.estimate = t.estimate WHERE $closedEst
"@
    }
    "  estimates"
  }

  # Stock adjustment notes (StockAdjustHead / StockAdjustDetail): TranType A adds, S subtracts; quantities positive.
  # PSTADJUSTMENT is not exported: its documents are countersale R / M bills, already in the transfers history.
  if ($History -contains "adjustments") {
    Get-ChildItem $hist -Filter "a_*.json" | Remove-Item
    ExportJson (Join-Path $hist "a_san.json") @"
SELECT $(& $clean 'h.StoreLocation') store, h.TranType t, h.SanNo san, $(& $d 'h.SanDate') sandate, $(& $bit 'h.Cancel') cancelled, h.Remarks remarks, h.UserID userid
FROM StockAdjustHead h WHERE h.SanDate < DATEADD(day, 1, @cutover)
"@
    ExportJson (Join-Path $hist "a_san_lines.json") @"
SELECT $(& $clean 'd.StoreLocation') store, d.TranType t, d.SanNo san, $(& $clean 'd.Part') part, d.PartFlag partflag, d.Qty qty, d.Rate rate, d.Amount amount, d.BalanceQty balance
FROM StockAdjustDetail d JOIN StockAdjustHead h ON h.StoreLocation = d.StoreLocation AND h.TranType = d.TranType AND h.SanNo = d.SanNo
WHERE h.SanDate < DATEADD(day, 1, @cutover)
"@
    "  stock adjustments"
  }

  # Challans (challanhead / challandetail): the branch's consumable issues to cost-centre parties (diesel, petrol,
  # gloves...), and their returns (ChallanRetHead / ChallanRetDetail). Legacy also keeps each return on the challan line
  # (qtyreturned): load.ts takes the returns from the return tables, and a returned quantity with no return document behind
  # it becomes a stand-in return (table 44 review). Returns are exported for every exported challan, also those dated after
  # the cutover: load.ts does not load those but needs them to tell the line's qtyreturned apart from a missing document.
  if ($History -contains "challans") {
    Get-ChildItem $hist -Filter "ch_*.json" | Remove-Item
    ExportJson (Join-Path $hist "ch_heads.json") @"
SELECT $(& $clean 'h.storelocation') store, h.challan, $(& $d 'h.challandate') dt, h.customer, h.custtype, h.gatepass, $(& $bit 'h.Cancel') cancelled,
       h.Engineer engineer, h.Machine machine, h.Ticket ticket, h.JobNo jobno, h.UserID userid, CONVERT(char(19), h.TRANTIME, 120) entered, h.ModeofTransport transport
FROM challanhead h WHERE h.challandate < DATEADD(day, 1, @cutover)
"@
    ExportJson (Join-Path $hist "ch_lines.json") @"
SELECT $(& $clean 'd.storelocation') store, d.challan, $(& $clean 'd.part') part, d.partflag, d.qtyissued qty, d.retailrate rate, $(& $bit 'd.Cancel') cancelled,
       d.qtyreturned returned, d.OrderNo orderno, d.Ticket lticket
FROM challandetail d JOIN challanhead h ON h.storelocation = d.storelocation AND h.challan = d.challan WHERE h.challandate < DATEADD(day, 1, @cutover)
"@
    ExportJson (Join-Path $hist "ch_ret_heads.json") @"
SELECT $(& $clean 'r.storelocation') store, r.challanreturn ret, $(& $d 'r.challanreturndt') dt, r.challan, $(& $bit 'r.FullReturn') fullreturn, $(& $bit 'r.Cancel') cancelled, r.UserID userid,
       CONVERT(char(19), r.TRANTIME, 120) entered
FROM ChallanRetHead r WHERE r.challanreturndt < DATEADD(day, 1, @cutover)
   OR EXISTS (SELECT 1 FROM challanhead h WHERE h.storelocation = r.storelocation AND h.challan = r.challan AND h.challandate < DATEADD(day, 1, @cutover))
"@
    ExportJson (Join-Path $hist "ch_ret_lines.json") @"
SELECT $(& $clean 'd.storelocation') store, d.challanreturn ret, $(& $clean 'd.part') part, d.partflag, d.qtyreturned qty, d.retailrate rate, $(& $bit 'd.Cancel') cancelled
FROM ChallanRetDetail d JOIN ChallanRetHead r ON r.storelocation = d.storelocation AND r.challanreturn = d.challanreturn
WHERE r.challanreturndt < DATEADD(day, 1, @cutover)
   OR EXISTS (SELECT 1 FROM challanhead h WHERE h.storelocation = r.storelocation AND h.challan = r.challan AND h.challandate < DATEADD(day, 1, @cutover))
"@
    "  challans"
  }

  # Stock taking (user decision 2026-12-23, table 47 review: all legacy history). PSTBatchHead = the batch (the app's stock
  # take; TranType S = stock audit), PhysicalStockHead = its count document(s) (PST doc, status A active, M completed,
  # L locked, C cancelled), PSTBinLocationUpdate = "Update Bin Location in Part Master" per count, PSTADJUSTMENT = the
  # stock adjustments a count posted (2011–2012 only), Auditormast = the auditors (names). Detail tables: tables 48–50.
  if ($History -contains "stocktakes") {
    Get-ChildItem $hist -Filter "st_*.json" | Remove-Item
    ExportJson (Join-Path $hist "st_batches.json") @"
SELECT $(& $clean 'b.Storelocation') store, b.TranType trantype, b.BatchNo batch, CONVERT(char(19), b.BatchDate, 120) dt, b.PSTType psttype, b.Status status,
       b.UserID userid, CONVERT(char(19), b.StatusUpdDate, 120) statusdt, b.StatusUpdBy statusby, b.CancelRemarks cancelremarks, $(& $bit 'b.XLUpload') xlupload
FROM PSTBatchHead b WHERE b.BatchDate < DATEADD(day, 1, @cutover)
"@
    ExportJson (Join-Path $hist "st_docs.json") @"
SELECT $(& $clean 'p.Storelocation') store, p.TranType trantype, p.PSTDocNo doc, CONVERT(char(19), p.PSTDocDate, 120) dt, p.PSTType psttype, p.BatchNo batch,
       p.UserID userid, p.Status status, CONVERT(char(19), p.StatusUpdDate, 120) statusdt, p.StatusUpdBy statusby, p.Remarks remarks, $(& $bit 'p.ThroughHHDC') hhdc,
       p.SEApprovedBy seby, CONVERT(char(19), p.SeApprovedDT, 120) sedt, CONVERT(char(19), p.LastUpdationDT, 120) lastdt, p.LastUpdatedBy lastby
FROM PhysicalStockHead p WHERE p.PSTDocDate < DATEADD(day, 1, @cutover)
"@
    ExportJson (Join-Path $hist "st_binupd.json") @"
SELECT $(& $clean 'u.Storelocation') store, u.TranType trantype, u.PSTDocNo doc, $(& $clean 'u.Part') part, u.PartFlag partflag, CONVERT(char(19), u.UpdateDate, 120) dt
FROM PSTBinLocationUpdate u WHERE u.UpdateDate < DATEADD(day, 1, @cutover)
"@
    ExportJson (Join-Path $hist "st_adjusted.json") @"
SELECT $(& $clean 'a.Storelocation') store, a.TranType trantype, a.PSTDocNo doc, COUNT(*) n FROM PSTADJUSTMENT a WHERE ISNULL(a.Cancelled, 0) = 0
GROUP BY a.Storelocation, a.TranType, a.PSTDocNo
"@
    # Count sheets (PSTDownloadHEAD, the handheld downloads; table 48 review), with how many of their lines were uploaded (U).
    ExportJson (Join-Path $hist "st_sheets.json") @"
WITH d AS (SELECT Storelocation, TranType, DownloadNo, SUM(CASE WHEN UploadStatus = 'U' THEN 1 ELSE 0 END) uploaded FROM PSTDownloadDETAIL GROUP BY Storelocation, TranType, DownloadNo)
SELECT $(& $clean 'h.Storelocation') store, h.TranType trantype, h.BatchNo batch, h.DownloadNo sheet, CONVERT(char(19), h.DownloadDate, 120) dt,
       h.PartType parttype, h.PurchaseSource source, h.PartCategory category, $(& $bit 'h.PartsHavingStk') withstock, h.PartDownloadOn sheeton, h.PartFrom pfrom, h.PartTo pto,
       $(& $bit 'h.CurStkDownloadtoHHDC') showstock, h.Checker checker, h.TotalDownloadedParts parts, h.DownloadBy downloadby, h.UploadBy uploadby,
       CONVERT(char(19), h.UploadDate, 120) uploaddt, h.CancelledBy cancelby, CONVERT(char(19), h.CancelDate, 120) canceldt, h.CancelRemarks cancelremarks, d.uploaded
FROM PSTDownloadHEAD h LEFT JOIN d ON d.Storelocation = h.Storelocation AND d.TranType = h.TranType AND d.DownloadNo = h.DownloadNo
WHERE h.DownloadDate < DATEADD(day, 1, @cutover)
"@
    # Stock take lines (table 49 review): the batch's parts (PSTBatchDetail; legacy adds a part found on a sheet to it and flags
    # the sheet line NewPart), and each count document's result (PhysicalStockDetail) with the adjustment it posted (PSTADJUSTMENT,
    # R = excess received, M = shortage issued; 2011–2012 only).
    ExportJson (Join-Path $hist "st_lines.json") @"
WITH b AS (SELECT Storelocation, TranType, BatchNo FROM PSTBatchHead WHERE BatchDate < DATEADD(day, 1, @cutover)),
 np AS (SELECT DISTINCT Storelocation, TranType, BatchNo, Part, PartFlag FROM PSTDownloadDETAIL WHERE NewPart = 1),
 dn AS (SELECT DISTINCT Storelocation, TranType, BatchNo, Part, PartFlag FROM PSTDownloadDETAIL WHERE ISNULL(NewPart, 0) = 0)
SELECT $(& $clean 'd.Storelocation') store, d.TranType trantype, d.BatchNo batch, $(& $clean 'd.Part') part, d.PartFlag partflag, d.Status status,
       d.LastDownloadNo sheet, d.currStock stock, d.BinLocation bin, CASE WHEN np.Part IS NOT NULL AND dn.Part IS NULL THEN 1 ELSE 0 END added
FROM PSTBatchDetail d JOIN b ON b.Storelocation = d.Storelocation AND b.TranType = d.TranType AND b.BatchNo = d.BatchNo
LEFT JOIN np ON np.Storelocation = d.Storelocation AND np.TranType = d.TranType AND np.BatchNo = d.BatchNo AND np.Part = d.Part AND np.PartFlag = d.PartFlag
LEFT JOIN dn ON dn.Storelocation = d.Storelocation AND dn.TranType = d.TranType AND dn.BatchNo = d.BatchNo AND dn.Part = d.Part AND dn.PartFlag = d.PartFlag
"@
    ExportJson (Join-Path $hist "st_counted.json") @"
SELECT $(& $clean 'p.Storelocation') store, p.TranType trantype, p.BatchNo batch, p.PSTDocNo doc, CONVERT(char(19), p.PSTDocDate, 120) docdt, $(& $clean 'p.Part') part,
       p.PartFlag partflag, p.QTY qty, p.DamageQty damaged, p.DlrRate rate, p.CurrStock stock, p.BinLocation bin, p.Remarks remarks,
       CONVERT(char(19), p.ScanDate, 120) scandt, p.Checker checker, $(& $bit 'p.wrongpart') wrong, a.AdjustType adjtype, a.AdjustQty adjqty
FROM PhysicalStockDetail p
LEFT JOIN PSTADJUSTMENT a ON a.Storelocation = p.Storelocation AND a.TranType = p.TranType AND a.PSTDocNo = p.PSTDocNo AND a.Part = p.Part AND a.PartFlag = p.PartFlag AND ISNULL(a.Cancelled, 0) = 0
WHERE p.PSTDocDate < DATEADD(day, 1, @cutover)
"@
    # Stock take counts (table 50 review): each scan uploaded from a sheet (PhyStkUploadLog) and each correction made on a count
    # document (PhyStkTranLog, old → new), in legacy order.
    ExportJson (Join-Path $hist "st_scans.json") @"
SELECT $(& $clean 'u.Storelocation') store, u.TranType trantype, u.BatchNo batch, u.DownloadNo sheet, $(& $clean 'u.Part') part, u.PartFlag partflag,
       u.BinLocation bin, u.FinalBin finalbin, CONVERT(char(19), u.ScanDate, 120) scandt, u.ScanQty qty, u.DamageQty damaged, u.Remarks remarks,
       $(& $bit 'u.NotScanned') notscanned, u.CHECKER checker
FROM PhyStkUploadLog u JOIN PSTBatchHead b ON b.Storelocation = u.Storelocation AND b.TranType = u.TranType AND b.BatchNo = u.BatchNo
WHERE b.BatchDate < DATEADD(day, 1, @cutover) ORDER BY u.ID
"@
    ExportJson (Join-Path $hist "st_corrections.json") @"
SELECT $(& $clean 't.Storelocation') store, t.TranType trantype, t.BatchNo batch, t.PSTDocNo doc, CONVERT(char(19), t.ChangeDate, 120) dt, $(& $clean 't.Part') part,
       t.PartFlag partflag, t.OldPhyQty oldqty, t.NewPhyQty newqty, t.OldDmgQty olddmg, t.NewDmgQty newdmg, t.OldRemarks oldremarks, t.NewRemarks newremarks
FROM PhyStkTranLog t WHERE t.ChangeDate < DATEADD(day, 1, @cutover) ORDER BY t.ID
"@
    ExportJson (Join-Path $hist "st_auditors.json") @"
SELECT a.Auditor auditor, a.auditortype auditortype, a.name name, CONVERT(char(10), a.CreationDate, 23) created, CONVERT(char(10), a.CancelledDate, 23) cancelled FROM Auditormast a
"@
    "  stock takes"
  }

  # The Mobis catalogue (FullpartList; the same list in every database). One row per part number: the latest. Part
  # numbers listed twice are exported to catalogue_dups for the report. The older PartListFull (to 2018) adds nothing.
  if ($History -contains "catalogue") {
    Get-ChildItem $hist -Filter "catalogue*.json" | Remove-Item
    ExportJson (Join-Path $hist "catalogue.json") @"
SELECT part, partflag, parttype, taxable, partdesc, partcategory, uom, dlrrate, rtlrate, $(& $d 'CreationDate') created FROM (
  SELECT f.*, ROW_NUMBER() OVER (PARTITION BY LTRIM(RTRIM(f.part)) ORDER BY f.CreationDate DESC) rn FROM FullpartList f
  WHERE NULLIF(LTRIM(RTRIM(f.part)), '') IS NOT NULL AND (f.CreationDate IS NULL OR f.CreationDate < DATEADD(day, 1, @cutover))) x WHERE rn = 1
"@
    ExportJson (Join-Path $hist "catalogue_dups.json") @"
SELECT LTRIM(RTRIM(part)) part, COUNT(*) n, MAX(partdesc) partdesc FROM FullpartList GROUP BY LTRIM(RTRIM(part)) HAVING COUNT(*) > 1
"@
    "  catalogue"
  }

  # Part rate history (legacy PartRateHistory, 2026-12-17: every year, user decision). 'E' = a dealer/retail rate edit
  # (by hand or a SUPERVISOR price run), 'D' = a part deleted from Part Master. The 'A' rows are a one-off seed dated
  # 2011-03-15, not real additions: left out (load.ts writes ADDED rows from partmast.CreationDate). No cutover limit:
  # the rates load from partmast as the backup has them, so the history runs up to the same point. ChangeDate keeps
  # its time (Lagos), so a price run at 00:00 is in force from that day on.
  if ($History -contains "rates") {
    Get-ChildItem $hist -Filter "rates_*.json" | Remove-Item
    $c = $conn.CreateCommand(); $c.CommandText = "SELECT YEAR(MIN(ChangeDate)), YEAR(MAX(ChangeDate)) FROM PartRateHistory WHERE AddorEdit IN ('E', 'D')"
    $r = $c.ExecuteReader(); [void]$r.Read(); $rFirst = $r.GetValue(0); $rLast = $r.GetValue(1); $r.Close()
    if ($rFirst -isnot [DBNull]) {
      foreach ($y in $rFirst..$rLast) {
        ExportJson (Join-Path $hist "rates_$y.json") @"
SELECT Part part, PartFlag partflag, $(& $d 'ChangeDate') d, CONVERT(char(8), ChangeDate, 108) t, OldDlrRate olddr, NewDlrRate newdr,
       OldRtlRate oldrr, NewRtlRate newrr, UserId userid, AddorEdit ae, PARTDESC partdesc, PartCategory partcategory
FROM PartRateHistory WHERE AddorEdit IN ('E', 'D') AND ChangeDate >= '$y-01-01' AND ChangeDate < '$($y + 1)-01-01'
"@
      }
    }
    "  part rate history"
  }

  # Part bin history (legacy PartBinHistory, 2026-12-17): every bin change, per store location. ChangeFrom P = Part
  # Master, B = stock taking. No cutover limit, as for rates: bins load from PARTBAL as the backup has them.
  if ($History -contains "bins") {
    Get-ChildItem $hist -Filter "bins.json" | Remove-Item
    ExportJson (Join-Path $hist "bins.json") @"
SELECT Storelocation store, Part part, PartFlag partflag, OldBin oldbin, NewBin newbin, $(& $d 'ChangeDateTime') d,
       CONVERT(char(8), ChangeDateTime, 108) t, UserID userid, ChangeFrom changefrom
FROM PartBinHistory ORDER BY ChangeDateTime, ID
"@
    "  part bin history"
  }

  # Year-end closing stock (legacy Year End, 2026-12-17: every frozen year, user decision). Legacy froze a year
  # (Fayear.FinancialYearFreezed) and carried each store's closing stock and its value at that day's dealer rate into
  # the next year's PARTBAL row as opnstock / opnamt. So the closing of year Y is the opening of the row after it.
  # yearend_<Y>.json per frozen year; yearend_frozen.json lists the years (the loader closes the books up to the last).
  if ($History -contains "yearend") {
    Get-ChildItem $hist -Filter "yearend_*.json" | Remove-Item
    ExportJson (Join-Path $hist "yearend_frozen.json") "SELECT fayear, $(& $bit 'FinancialYearFreezed') frozen FROM Fayear ORDER BY fayear"
    $c = $conn.CreateCommand(); $c.CommandText = "SELECT fayear FROM Fayear WHERE FinancialYearFreezed = 1 ORDER BY fayear"
    $r = $c.ExecuteReader(); $frozen = @(); while ($r.Read()) { $frozen += $r.GetString(0).Trim() }; $r.Close()
    foreach ($fy in $frozen) {
      $y = [int]$fy.Substring(0, 4)
      $next = "$($y + 1)$($y + 2)"
      ExportJson (Join-Path $hist "yearend_$y.json") @"
SELECT $(& $clean 'n.storelocation') store, n.part, n.partflag, n.opnstock qty, n.opnamt amt, $(& $clean 'c.location') bin
FROM PARTBAL n LEFT JOIN PARTBAL c ON c.fayear = '$fy' AND c.storelocation = n.storelocation AND c.part = n.part AND c.partflag = n.partflag
WHERE n.fayear = '$next' AND (ISNULL(n.opnstock, 0) <> 0 OR ISNULL(n.opnamt, 0) <> 0)
"@
    }
    # Legacy's first year opens with the stock the system started with (KP 2004: 2,603 lines). That year before it was
    # never frozen, but its closing is this opening: it loads as that year's snapshot too (user, 2026-12-17).
    $c = $conn.CreateCommand(); $c.CommandText = "SELECT MIN(fayear) FROM Fayear"
    $firstFy = [string]$c.ExecuteScalar()
    if ($firstFy) {
      $firstFy = $firstFy.Trim(); $y = [int]$firstFy.Substring(0, 4) - 1
      ExportJson (Join-Path $hist "yearend_$y.json") @"
SELECT $(& $clean 'storelocation') store, part, partflag, opnstock qty, opnamt amt, $(& $clean 'location') bin
FROM PARTBAL WHERE fayear = '$firstFy' AND (ISNULL(opnstock, 0) <> 0 OR ISNULL(opnamt, 0) <> 0)
"@
    }
    "  year-end closing stock ($($frozen.Count) frozen years, and the opening of the first)"
  }

  # Cases and packing lists (CaseHeader / CaseDetail): CB = a case packed for a branch STN, PB = the STN's packing
  # list (gate pass, waybill, courier); CC / PC = the same for a counter sale (no such record in our system: counted).
  # CSSTNNo = the STN (or sale) bill number.
  if ($History -contains "cases") {
    Get-ChildItem $hist -Filter "k_*.json" | Remove-Item
    ExportJson (Join-Path $hist "k_heads.json") @"
SELECT $(& $clean 'h.Storelocation') store, h.CaseNo caseno, h.Trantype t, $(& $d 'h.CaseDate') casedate, h.Packer packer, $(& $clean 'h.Branch') branch, h.TotalQty totalqty,
       $(& $bit 'h.Cancelled') cancelled, h.CancelRemark cancelremark, h.Status status, h.CSSTNNo doc, h.gatepass, h.WayBillNo waybill, h.CourierName courier,
       $(& $d 'h.CourierDate') courierdate, h.ConsignmentWeight weight, h.DispMode dispmode, h.GRNo grno, h.User_Id userid,
       CONVERT(char(8), h.PackingTime, 108) packtime
FROM CaseHeader h WHERE h.CaseDate < DATEADD(day, 1, @cutover)
"@
    ExportJson (Join-Path $hist "k_lines.json") @"
SELECT $(& $clean 'd.Storelocation') store, d.CaseNo caseno, d.Trantype t, $(& $clean 'd.Part') part, d.Partflag partflag, d.Qty qty, $(& $bit 'd.Cancelled') cancelled,
       LTRIM(RTRIM(d.CPONo)) orderno, $(& $clean 'd.partordered') partordered, d.partflagordered flagordered
FROM CaseDetail d WHERE d.Trantype IN ('CB', 'CC') AND EXISTS (SELECT 1 FROM CaseHeader h WHERE h.CaseNo = d.CaseNo AND h.Trantype = d.Trantype AND h.CaseDate < DATEADD(day, 1, @cutover))
"@
    # Which cases each packing list holds (CaseDetail PB / PC rows: CaseNo = the case, PackId = the packing list). Used for
    # the packing lists whose header names no STN or bill (CPD 3): the STN is their case's (table 22 review, 2026-12-22).
    ExportJson (Join-Path $hist "k_packlinks.json") @"
SELECT $(& $clean 'd.Storelocation') store, d.Trantype t, d.CaseNo caseno, d.PackId packid
FROM CaseDetail d WHERE d.Trantype IN ('PB', 'PC') AND EXISTS (SELECT 1 FROM CaseHeader h WHERE h.Storelocation = d.Storelocation AND h.CaseNo = d.PackId
  AND h.Trantype = d.Trantype AND h.CaseDate < DATEADD(day, 1, @cutover))
"@
    "  cases"
  }
}

$conn.Close()
$meta = [ordered]@{ database = $Database; cutover = $Cutover; server = $Server; exportedAt = (Get-Date).ToString("yyyy-MM-dd HH:mm"); allHistory = [bool]$AllHistory; years = $Years; estimateDays = $EstimateDays; orderMonths = $OrderMonths }
[IO.File]::WriteAllText((Join-Path $out "meta.json"), (ConvertTo-Json $meta), (New-Object Text.UTF8Encoding $false))
"Written to $out"
