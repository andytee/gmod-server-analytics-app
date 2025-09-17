# create_and_push_github.ps1
# Usage: Open PowerShell in the project root and run: .\create_and_push_github.ps1

# --- Config ---
$repoName = "gmod-server-analytics-app"
$private = $false         # public repo
$branch = "main"
# ----------------

# Ensure gh is installed
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
  Write-Error "gh (GitHub CLI) is not installed. Install from https://cli.github.com/ then run 'gh auth login'."
  exit 1
}

# Ensure git is installed
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Error "git is not installed. Install from https://git-scm.com/ and try again."
  exit 1
}

# Make sure we're in a git working directory or init one
if (-not (Test-Path .git)) {
  git init
  Write-Host "Initialized empty git repository."
}

# Ensure .gitignore exists (optional)
if (-not (Test-Path .gitignore)) {
  @"
# Node
node_modules/
.next/
out/

# Env files
.env
.env.local
.env.*.local

# Logs
npm-debug.log*
yarn-debug.log*
yarn-error.log*

# Editor
.vscode/
.idea/
"@ | Out-File -Encoding UTF8 .gitignore
  Write-Host "Created default .gitignore"
}

# Stage files
git add .

# If there are no commits yet, create initial commit
$hasCommits = (& git rev-parse --verify HEAD 2>$null) -ne $null
if (-not $hasCommits) {
  git commit -m "Initial commit: add project files" --allow-empty
  Write-Host "Created initial commit."
} else {
  # If there are staged changes, commit them
  $status = git status --porcelain
  if ($status) {
    git commit -m "Project: update files"
    Write-Host "Committed staged changes."
  } else {
    Write-Host "No changes to commit."
  }
}

# Create repo on GitHub using gh
$visibility = if ($private) { "--private" } else { "--public" }
# See if repo already exists under the authenticated user
$existing = gh repo view $repoName 2>$null
if ($LASTEXITCODE -eq 0) {
  Write-Host "Repository '$repoName' already exists on GitHub; skipping create."
} else {
  gh repo create $repoName $visibility --confirm
  if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to create GitHub repo via gh. Check your gh login and permissions."
    exit 1
  }
  Write-Host "Created GitHub repository '$repoName'."
}

# Add remote if not present or update origin URL
$remotes = git remote
if ($remotes -notcontains "origin") {
  $originUrl = gh repo view $repoName --json sshUrl -q .sshUrl 2>$null
  if (-not $originUrl) {
    # fallback to HTTPS
    $originUrl = gh repo view $repoName --json url -q .url
  }
  if (-not $originUrl) {
    Write-Error "Could not determine remote URL for the created repo."
    exit 1
  }
  git remote add origin $originUrl
  Write-Host "Added remote origin -> $originUrl"
} else {
  Write-Host "Remote 'origin' already exists; leaving it as-is."
}

# Ensure branch exists and push
git branch --show-current | Out-Null
$currentBranch = (git rev-parse --abbrev-ref HEAD)
if ($currentBranch -ne $branch) {
  # create/switch to desired branch
  git checkout -B $branch
  Write-Host "Checked out branch '$branch'."
}
git push -u origin $branch --force
Write-Host "Pushed to origin/$branch and set upstream."