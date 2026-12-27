param([string]$Sdk = "$env:ProgramFiles\Microsoft Visual Studio\18\Community\Common7\IDE\CommonExtensions\Microsoft\ModelBuilder")
$ErrorActionPreference = "Stop"
$lib = Join-Path $PSScriptRoot "webview2"
New-Item -ItemType Directory -Force -Path $lib | Out-Null
foreach($file in "Microsoft.Web.WebView2.Core.dll","Microsoft.Web.WebView2.WinForms.dll","runtimes\win-x64\native\WebView2Loader.dll"){
    Copy-Item -LiteralPath (Join-Path $Sdk $file) -Destination $lib
}
$out = Join-Path (Split-Path $PSScriptRoot) "SangaKeiko.exe"
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ "/out:$out" "/reference:$lib\Microsoft.Web.WebView2.Core.dll" "/reference:$lib\Microsoft.Web.WebView2.WinForms.dll" "$PSScriptRoot\SangaKeiko.cs"
if($LASTEXITCODE){throw "Build failed"}
