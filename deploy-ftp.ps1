param(
    [Parameter(Mandatory = $true)]
    [string] $Server,

    [Parameter(Mandatory = $true)]
    [string] $Username,

    [Parameter(Mandatory = $true)]
    [string] $RemotePath,

    [int] $Port = 21
)

$ErrorActionPreference = 'Stop'

if ($Server -match '^ftp(s)?://') {
    throw 'Pass only the FTP hostname, without ftp:// or ftps://.'
}

$RemotePath = $RemotePath.Trim('/')
if ($RemotePath -eq '.') { $RemotePath = '' }
if ($RemotePath -split '/' | Where-Object { $_ -eq '..' -or $_ -eq '.' }) {
    throw 'RemotePath cannot contain . or .. path segments.'
}

$files = @(
    'app.js',
    'server.js',
    'schema.sql',
    'index.html',
    'client.js',
    'styles.css',
    'package.json',
    'package-lock.json'
)

foreach ($file in $files) {
    if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot $file) -PathType Leaf)) {
        throw "Required deployment file is missing: $file"
    }
}

$securePassword = Read-Host 'FTP password' -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
    $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
}

function New-FtpRequest([string[]] $PathParts, [string] $Method) {
    $encodedPath = (@($PathParts | ForEach-Object { [Uri]::EscapeDataString($_) }) -join '/')
    if ($encodedPath) { $encodedPath = "/$encodedPath" } else { $encodedPath = '/' }
    if ($Method -eq [Net.WebRequestMethods+Ftp]::ListDirectory) { $encodedPath = "$encodedPath/" }
    $request = [Net.FtpWebRequest]::Create([Uri]::new("ftp://${Server}:$Port$encodedPath"))
    $request.Method = $Method
    $request.Credentials = [Net.NetworkCredential]::new($Username, $password)
    $request.EnableSsl = $false
    $request.UseBinary = $true
    $request.UsePassive = $true
    $request.KeepAlive = $false
    return $request
}

function Get-FtpDirectory([string[]] $PathParts) {
    $request = New-FtpRequest $PathParts ([Net.WebRequestMethods+Ftp]::ListDirectory)
    $response = $request.GetResponse()
    try {
        $reader = [IO.StreamReader]::new($response.GetResponseStream())
        try { $listing = $reader.ReadToEnd() } finally { $reader.Dispose() }
    } finally { $response.Dispose() }
    return @($listing -split "`r?`n" | Where-Object { $_ -and $_ -ne '.' -and $_ -ne '..' })
}

function Remove-FtpDirectoryContents([string[]] $PathParts) {
    foreach ($name in (Get-FtpDirectory $PathParts)) {
        if ($name.Contains('/') -or $name.Contains('\') -or $name -eq '.' -or $name -eq '..') {
            throw "FTP returned an unsafe directory entry: $name"
        }
        if ($PathParts.Count -eq $targetParts.Count -and $name -in @('.htaccess', 'public', 'tmp')) {
            Write-Host "Preserving hosting-managed '$name' in '$targetDisplay'"
            continue
        }
        $childParts = @($PathParts) + @($name)
        $isDirectory = $false
        try {
            $null = Get-FtpDirectory $childParts
            $isDirectory = $true
        } catch {
            # A regular file cannot be listed as a directory; delete it below.
        }

        if ($isDirectory) {
            Remove-FtpDirectoryContents $childParts
            $request = New-FtpRequest $childParts ([Net.WebRequestMethods+Ftp]::RemoveDirectory)
        } else {
            $request = New-FtpRequest $childParts ([Net.WebRequestMethods+Ftp]::DeleteFile)
        }
        $response = $request.GetResponse()
        $response.Dispose()
        Write-Host "Deleted remote item /$($childParts -join '/')"
    }
}

$targetParts = @($RemotePath -split '/' | Where-Object { $_ })
if ($targetParts.Count -eq 0) {
    throw 'RemotePath must name the app folder under the FTP account root (for example /chatty), not the FTP root.'
}
$targetDisplay = if ($targetParts.Count) { '/' + ($targetParts -join '/') } else { '/' }
Write-Host "Clearing FTP app directory '$targetDisplay' and preserving .htaccess, public, and tmp."

try {
    Remove-FtpDirectoryContents $targetParts
    foreach ($file in $files) {
        $localPath = Join-Path $PSScriptRoot $file
        $request = New-FtpRequest (@($targetParts) + @($file)) ([Net.WebRequestMethods+Ftp]::UploadFile)

        $content = [IO.File]::ReadAllBytes($localPath)
        $request.ContentLength = $content.Length
        Write-Host "Uploading $file to FTP directory '$targetDisplay'"
        try {
            $stream = $request.GetRequestStream()
        } catch {
            throw "FTP rejected '$file' in '$targetDisplay' ($($_.Exception.Message)). Check that RemotePath is relative to the FTP account's root and that the account can write there."
        }
        try {
            $stream.Write($content, 0, $content.Length)
        } finally {
            $stream.Dispose()
        }

        $response = $request.GetResponse()
        try {
            Write-Host "Uploaded $file"
        } finally {
            $response.Dispose()
        }
    }
} finally {
    $password = $null
}

Write-Host ''
Write-Host 'Upload complete. In cPanel, install/rebuild dependencies and restart the Node.js app.'
Write-Host 'This upload used plain FTP; the login and files were not encrypted in transit.'
Write-Host 'Keep DATABASE_URL configured in the hosting panel; this script does not upload secrets.'
