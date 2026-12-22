# Builds whisper.cpp's whisper-cli with the Vulkan GPU backend (falls back to CPU)
# and places it where Tauri bundles it as a sidecar:
#   src-tauri/binaries/whisper-cli-x86_64-pc-windows-msvc.exe
#
# Needs: Git, CMake, Ninja, Visual Studio 2022 C++ Build Tools, Vulkan SDK (VULKAN_SDK set).
#   winget install Kitware.CMake Ninja-build.Ninja KhronosGroup.VulkanSDK
param(
  [string]$Tag = "v1.9.6"
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
# The Vulkan shader build nests deep folders; keep the root short to stay under
# Windows' 260-character path limit.
$work = Join-Path $env:TEMP "wcpp"
$src = Join-Path $work "whisper.cpp-$Tag"
$out = Join-Path $root "src-tauri\binaries"

if (-not $env:VULKAN_SDK) {
  $env:VULKAN_SDK = [Environment]::GetEnvironmentVariable("VULKAN_SDK", "Machine")
}
if (-not $env:VULKAN_SDK) { throw "VULKAN_SDK is not set; install the Vulkan SDK first." }
$cmake = (Get-Command cmake -ErrorAction SilentlyContinue).Source
if (-not $cmake) { $cmake = "C:\Program Files\CMake\bin\cmake.exe" }

New-Item -ItemType Directory -Force $work, $out | Out-Null
if (-not (Test-Path $src)) {
  git clone --depth 1 --branch $Tag https://github.com/ggml-org/whisper.cpp.git $src
}

# Build with Ninja inside the MSVC x64 environment: the Visual Studio generator's
# nested shader-tool project exceeds Windows' 260-character path limit.
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -all -products * -format json | ConvertFrom-Json | Select-Object -First 1
$vcvars = Join-Path $vs.installationPath "VC\Auxiliary\Build\vcvars64.bat"
cmd /c "`"$vcvars`" >nul && set" | ForEach-Object {
  if ($_ -match "^([^=]+)=(.*)$") { Set-Item -Path "env:$($Matches[1])" -Value $Matches[2] }
}
$ninja = (Get-Command ninja -ErrorAction SilentlyContinue).Source
if (-not $ninja) {
  # winget's install may not be on PATH until a new shell starts.
  $ninja = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages" -Recurse -Depth 2 -Filter ninja.exe `
    -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $ninja) { throw "Ninja is not installed (winget install Ninja-build.Ninja)." }

$build = Join-Path $src "build-vulkan"
& $cmake -S $src -B $build -G Ninja `
  "-DCMAKE_MAKE_PROGRAM=$ninja" `
  -DCMAKE_BUILD_TYPE=Release `
  -DGGML_VULKAN=ON `
  -DGGML_NATIVE=OFF `
  -DGGML_OPENMP=OFF `
  -DBUILD_SHARED_LIBS=OFF `
  -DWHISPER_BUILD_TESTS=OFF `
  -DWHISPER_BUILD_SERVER=ON `
  -DCMAKE_POLICY_DEFAULT_CMP0091=NEW `
  -DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded
if ($LASTEXITCODE) { throw "CMake configure failed" }
& $cmake --build $build --config Release --target whisper-cli whisper-server -j
if ($LASTEXITCODE) { throw "Build failed" }

$cli = Get-ChildItem -Path $build -Recurse -Filter whisper-cli.exe | Select-Object -First 1
Copy-Item $cli.FullName (Join-Path $out "whisper-cli-x86_64-pc-windows-msvc.exe") -Force
$srv = Get-ChildItem -Path $build -Recurse -Filter whisper-server.exe | Select-Object -First 1
Copy-Item $srv.FullName (Join-Path $out "whisper-server-x86_64-pc-windows-msvc.exe") -Force
Write-Host "Built $($cli.FullName) and $($srv.FullName) -> $out"
