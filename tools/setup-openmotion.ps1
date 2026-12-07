param([switch]$SkipReferenceFilms)

$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath $PSScriptRoot).Parent.FullName
function Run([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program $($Arguments -join ' ') exited with $LASTEXITCODE" }
}

Push-Location -LiteralPath $root
try {
    $oldSmudge = $env:GIT_LFS_SKIP_SMUDGE
    try {
        $env:GIT_LFS_SKIP_SMUDGE = '1'
        Run git @('-c', 'core.longpaths=true', 'submodule', 'update', '--init', '--depth', '1')
    } finally { $env:GIT_LFS_SKIP_SMUDGE = $oldSmudge }
    foreach ($checkout in 'third-party/openmotion', 'third-party/openmotion-local') {
        Run git @('-C', $checkout, 'lfs', 'pull', '--include=*', '--exclude=')
        Run npm.cmd @('--prefix', $checkout, 'ci', '--no-audit', '--no-fund')
    }
    Run node @('tools/sync-openmotion-media.mjs')
    Run npm.cmd @('--prefix', 'third-party/openmotion-local', 'run', 'media:pull')
    Run npm.cmd @('--prefix', 'third-party/openmotion-local', 'run', 'build:studio')
    Run node @('tools/sync-openmotion-registry.mjs')
    if (!$SkipReferenceFilms) { Run node @('tools/sync-openmotion-references.mjs') }
} finally { Pop-Location }
