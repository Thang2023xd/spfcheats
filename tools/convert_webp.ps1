Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapEncoder,Windows.Graphics,ContentType=WindowsRuntime] | Out-Null
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Await($op, $type) { $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(); return $t.Result }

$srcDir = 'D:\dwload\football_captain_portraits_external\portraits'
$tmpDir = Join-Path $env:TEMP 'webp_conv'
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
$targets = @('Athletic_Bilbao.jpg','Bologna.png','Hoàng_Anh_Gia_Lai.jpg','Indonesia.jpg','Mallorca.png','Newcastle.jpg','TP_Hồ_Chí_Minh.jpg','Wigan.jpg')
$slugs = @('athletic_bilbao','bologna','hoang_anh_gia_lai','indonesia','mallorca','newcastle','tp_ho_chi_minh','wigan')

for ($i = 0; $i -lt $targets.Count; $i++) {
  $src = Join-Path $srcDir $targets[$i]
  $tmpWebp = Join-Path $tmpDir ($slugs[$i] + '.webp')
  $tmpPng = Join-Path $tmpDir ($slugs[$i] + '.png')
  Copy-Item $src $tmpWebp -Force
  $sf = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($tmpWebp)) ([Windows.Storage.StorageFile])
  $stream = Await ($sf.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
  $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $sbmp = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $stream.Dispose()
  $outFolder = Await ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($tmpDir)) ([Windows.Storage.StorageFolder])
  $outFile = Await ($outFolder.CreateFileAsync($slugs[$i] + '.png', [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])
  $outStream = Await ($outFile.OpenAsync([Windows.Storage.FileAccessMode]::ReadWrite)) ([Windows.Storage.Streams.IRandomAccessStream])
  $enc = Await ([Windows.Graphics.Imaging.BitmapEncoder]::CreateAsync([Windows.Graphics.Imaging.BitmapEncoder]::PngEncoderId, $outStream)) ([Windows.Graphics.Imaging.BitmapEncoder])
  $enc.SetSoftwareBitmap($sbmp)
  $t2 = $asTaskAction.Invoke($null, @($enc.FlushAsync())); $t2.Wait()
  $outStream.Dispose(); $sbmp.Dispose()

  $orig = [System.Drawing.Bitmap]::FromFile($tmpPng)
  $side = [int]([Math]::Min($orig.Width, $orig.Height) * 0.85)
  $sx = [int](($orig.Width - $side) / 2)
  $sy = [int]([Math]::Min($orig.Height - $side, $orig.Height * 0.04))
  if ($sy -lt 0) { $sy = 0 }
  $bmp = New-Object System.Drawing.Bitmap(64, 64, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.DrawImage($orig, (New-Object System.Drawing.Rectangle(0, 0, 64, 64)), (New-Object System.Drawing.Rectangle($sx, $sy, $side, $side)), [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose(); $orig.Dispose()

  $visited = New-Object 'bool[,]' 64, 64
  $q = New-Object 'System.Collections.Generic.Queue[int[]]'
  foreach ($pt in @(@(0,0), @(63,0), @(0,63), @(63,63))) {
    $c = $bmp.GetPixel($pt[0], $pt[1])
    if ($c.A -gt 20) { $q.Enqueue(@($pt[0], $pt[1], [int]$c.R, [int]$c.G, [int]$c.B)); $visited[$pt[0], $pt[1]] = $true }
  }
  while ($q.Count -gt 0) {
    $cur = $q.Dequeue(); $x = $cur[0]; $y = $cur[1]; $r0 = $cur[2]; $g0 = $cur[3]; $b0 = $cur[4]
    $fdx = ($x - 31.5) / 21.0; $fdy = ($y - 31.5) / 22.0
    if (($fdx*$fdx + $fdy*$fdy) -lt 1.0) { continue }
    $px = $bmp.GetPixel($x, $y)
    $dist = [Math]::Abs([int]$px.R - $r0) + [Math]::Abs([int]$px.G - $g0) + [Math]::Abs([int]$px.B - $b0)
    if ($dist -lt 28) {
      $bmp.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(0, 0, 0, 0))
      foreach ($d in @(@(1,0), @(-1,0), @(0,1), @(0,-1))) {
        $nx = $x + $d[0]; $ny = $y + $d[1]
        if ($nx -ge 0 -and $nx -lt 64 -and $ny -ge 0 -and $ny -lt 64 -and -not $visited[$nx, $ny]) {
          $visited[$nx, $ny] = $true; $q.Enqueue(@($nx, $ny, $r0, $g0, $b0))
        }
      }
    }
  }
  for ($y = 0; $y -lt 64; $y++) {
    for ($x = 0; $x -lt 64; $x++) {
      $dx = ($x - 31.5) / 30.5; $dy = ($y - 31.5) / 30.5
      if (($dx*$dx + $dy*$dy) -gt 1.0) { $bmp.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(0, 0, 0, 0)) }
    }
  }
  $d1 = Join-Path 'D:\dwload\kingofport\web\portraits' ($slugs[$i] + '.png')
  $d2 = Join-Path 'D:\dwload\kingofport\docs\portraits' ($slugs[$i] + '.png')
  $bmp.Save($d1, [System.Drawing.Imaging.ImageFormat]::Png)
  Copy-Item $d1 $d2 -Force
  $bmp.Dispose()
  Write-Host 'Converted & cropped:' $slugs[$i]
}
Remove-Item $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
