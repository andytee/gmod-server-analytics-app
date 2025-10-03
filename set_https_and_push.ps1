# set_https_and_push.ps1
# Run from project root: .\set_https_and_push.ps1

$owner = "andytee"
$repo = "gmod-server-analytics-app"
$remoteUrl = "https://github.com/$owner/$repo.git"
$branch = "main"

# Ensure git exists
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Error "git not found. Install git and try again."
  exit 1
}

# Ensure we're in a git repo
if (-not (Test-Path .git)) {
  git init
  Write-Host "Initialized git repository."
}

# Set remote to HTTPS (create or update)
$remotes = git remote
if ($remotes -notcontains "origin") {
  git remote add origin $remoteUrl
  Write-Host "Added origin -> $remoteUrl"
} else {
  git remote set-url origin $remoteUrl
  Write-Host "Updated origin to -> $remoteUrl"
}

# Ensure branch exists and push
$current = git rev-parse --abbrev-ref HEAD
if ($current -ne $branch) {
  git checkout -B $branch
  Write-Host "Switched to branch $branch"
}

# Push
Write-Host "Pushing to $remoteUrl (you may be prompted for credentials)..."
git push -u origin $branch
if ($LASTEXITCODE -ne 0) {
  Write-Error "Push failed. Inspect output above for details."
  exit 1
}
Write-Host "Push succeeded. Repository is on GitHub at $remoteUrl"
