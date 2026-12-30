# Regenerate Pawn's app icons from the source artwork in assets/.
# Source: assets\Elegant Pawn Chess Icon.png (1254x1254)
# Outputs:
#   build\icon.png       512x512  (electron-builder / BrowserWindow)
#   build\icon.ico       16-256 multi-size (Windows executable + NSIS installer)
#   public\icon.png      512x512  (web favicon, copied to dist/ by Vite)
#   public\favicon.ico   multi-size (web favicon fallback)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$sourcePath = Join-Path $root 'assets\Elegant Pawn Chess Icon.png'
if (-not (Test-Path $sourcePath)) { throw "Source icon not found: $sourcePath" }

$src = [System.Drawing.Image]::FromFile($sourcePath)
if ($src.Width -ne $src.Height) { throw "Source icon must be square, got $($src.Width)x$($src.Height)" }

function Get-ResizedPngBytes([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size)
  try {
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    try {
      $gfx.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $gfx.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $gfx.DrawImage($src, 0, 0, $size, $size)
    } finally { $gfx.Dispose() }
    $ms = New-Object System.IO.MemoryStream
    try {
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      return ,$ms.ToArray()  # comma prevents PowerShell unrolling the byte array
    } finally { $ms.Dispose() }
  } finally { $bmp.Dispose() }
}

# --- 512x512 PNG ---
$png512 = Get-ResizedPngBytes 512
foreach ($dir in 'build', 'public') {
  $d = Join-Path $root $dir
  if (-not (Test-Path $d)) { New-Item -ItemType Directory -Path $d | Out-Null }
}
[System.IO.File]::WriteAllBytes((Join-Path $root 'build\icon.png'), $png512)
[System.IO.File]::WriteAllBytes((Join-Path $root 'public\icon.png'), $png512)

# --- Multi-size ICO (PNG-compressed entries, supported since Windows Vista) ---
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$images = @{}
foreach ($s in $sizes) { $images[$s] = Get-ResizedPngBytes $s }

$ms = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($ms)
try {
  $bw.Write([uint16]0)            # reserved
  $bw.Write([uint16]1)            # type: icon
  $bw.Write([uint16]$sizes.Count)
  $offset = 6 + 16 * $sizes.Count
  foreach ($s in $sizes) {
    $dim = $s; if ($s -eq 256) { $dim = 0 }  # 0 means 256 in ICO entries
    $bw.Write([byte]$dim)                    # width
    $bw.Write([byte]$dim)                    # height
    $bw.Write([byte]0)             # palette colors
    $bw.Write([byte]0)             # reserved
    $bw.Write([uint16]1)           # color planes
    $bw.Write([uint16]32)          # bits per pixel
    $bw.Write([uint32]$images[$s].Length)
    $bw.Write([uint32]$offset)
    $offset += $images[$s].Length
  }
  foreach ($s in $sizes) { $bw.Write([byte[]]$images[$s]) }
  $bw.Flush()
  $icoBytes = $ms.ToArray()
} finally { $bw.Dispose(); $ms.Dispose() }

[System.IO.File]::WriteAllBytes((Join-Path $root 'build\icon.ico'), $icoBytes)
[System.IO.File]::WriteAllBytes((Join-Path $root 'public\favicon.ico'), $icoBytes)

$src.Dispose()
Write-Output "Wrote build\icon.png, build\icon.ico, public\icon.png, public\favicon.ico from $sourcePath"
