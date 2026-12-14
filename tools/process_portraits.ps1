Add-Type -AssemblyName System.Drawing

$srcDir = "D:\dwload\football_captain_portraits_external\portraits"
$outWeb = "D:\dwload\kingofport\web\portraits"
$outDocs = "D:\dwload\kingofport\docs\portraits"
New-Item -ItemType Directory -Force -Path $outWeb, $outDocs | Out-Null

function Remove-Accents([string]$s) {
  $s = $s -replace 'Đ','D' -replace 'đ','d'
  $norm = $s.Normalize([Text.NormalizationForm]::FormD)
  $sb = New-Object Text.StringBuilder
  foreach ($c in $norm.ToCharArray()) {
    if ([Globalization.CharUnicodeInfo]::GetUnicodeCategory($c) -ne [Globalization.UnicodeCategory]::NonSpacingMark) {
      [void]$sb.Append($c)
    }
  }
  return ($sb.ToString() -replace '[^A-Za-z0-9_-]', '_').ToLower()
}

$files = Get-ChildItem $srcDir
$count = 0
foreach ($f in $files) {
  $slug = Remove-Accents ([IO.Path]::GetFileNameWithoutExtension($f.Name))
  try {
    $orig = [System.Drawing.Bitmap]::FromFile($f.FullName)
    $side = [int]([Math]::Min($orig.Width, $orig.Height) * 0.85)
    if ($side -lt 16) { $side = [Math]::Min($orig.Width, $orig.Height) }
    $sx = [int](($orig.Width - $side) / 2)
    $sy = [int]([Math]::Min($orig.Height - $side, $orig.Height * 0.04))
    if ($sy -lt 0) { $sy = 0 }

    $bmp = New-Object System.Drawing.Bitmap(64, 64, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($orig, (New-Object System.Drawing.Rectangle(0, 0, 64, 64)), (New-Object System.Drawing.Rectangle($sx, $sy, $side, $side)), [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()
    $orig.Dispose()

    # Edge flood-fill background removal from 4 corners + oval head crop
    $visited = New-Object 'bool[,]' 64, 64
    $q = New-Object 'System.Collections.Generic.Queue[int[]]'
    foreach ($pt in @(@(0,0), @(63,0), @(0,63), @(63,63))) {
      $c = $bmp.GetPixel($pt[0], $pt[1])
      if ($c.A -gt 20) {
        $q.Enqueue(@($pt[0], $pt[1], [int]$c.R, [int]$c.G, [int]$c.B))
        $visited[$pt[0], $pt[1]] = $true
      }
    }
    while ($q.Count -gt 0) {
      $cur = $q.Dequeue()
      $x = $cur[0]; $y = $cur[1]; $r0 = $cur[2]; $g0 = $cur[3]; $b0 = $cur[4]
      # Protect inner face area so flood-fill never eats into the face/eyes/hair
      $fdx = ($x - 31.5) / 21.0
      $fdy = ($y - 31.5) / 22.0
      if (($fdx*$fdx + $fdy*$fdy) -lt 1.0) { continue }
      $px = $bmp.GetPixel($x, $y)
      $dist = [Math]::Abs([int]$px.R - $r0) + [Math]::Abs([int]$px.G - $g0) + [Math]::Abs([int]$px.B - $b0)
      if ($dist -lt 28) {
        $bmp.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(0, 0, 0, 0))
        foreach ($d in @(@(1,0), @(-1,0), @(0,1), @(0,-1))) {
          $nx = $x + $d[0]; $ny = $y + $d[1]
          if ($nx -ge 0 -and $nx -lt 64 -and $ny -ge 0 -and $ny -lt 64 -and -not $visited[$nx, $ny]) {
            $visited[$nx, $ny] = $true
            $q.Enqueue(@($nx, $ny, $r0, $g0, $b0))
          }
        }
      }
    }
    # Soft oval mask to clean outer corners
    for ($y = 0; $y -lt 64; $y++) {
      for ($x = 0; $x -lt 64; $x++) {
        $dx = ($x - 31.5) / 30.5
        $dy = ($y - 31.5) / 31.5
        if (($dx*$dx + $dy*$dy) -gt 1.0) {
          $bmp.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(0, 0, 0, 0))
        }
      }
    }

    $dest1 = Join-Path $outWeb ($slug + ".png")
    $dest2 = Join-Path $outDocs ($slug + ".png")
    $bmp.Save($dest1, [System.Drawing.Imaging.ImageFormat]::Png)
    Copy-Item $dest1 $dest2 -Force
    $bmp.Dispose()
    $count++
  } catch {
    Write-Host "Skip $($f.Name): $_"
  }
}
Write-Host "Processed $count portraits!"
