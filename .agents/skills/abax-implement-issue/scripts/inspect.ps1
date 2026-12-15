#requires -Version 7.0
# GitHub только для чтения. Отбор не даёт права начинать работу.
param([ValidateRange(0,2147483647)][int]$Pr = 0, [switch]$Checks)
$ErrorActionPreference = 'Stop'
if ($Checks) {
    if ($Pr -or !(Test-Path -LiteralPath './package.json') -or !(Test-Path -LiteralPath './scripts/check-boundaries.mjs')) {
        throw 'Для -Checks нужен корень Abax без параметра -Pr.'
    }
    foreach ($task in 'typecheck','typecheck:tests','check:boundaries','format:check','test') {
        & npm run $task
        if ($LASTEXITCODE -ne 0) { throw "Ошибка проверки $task" }
    }
    return
}
$repo = 'MotoIlyuha/Abax'
function Read-AbaxGitHub {
    $result = & gh @args
    if ($LASTEXITCODE -ne 0) { throw 'GitHub не ответил. Выбор остановлен.' }
    $result | ConvertFrom-Json
}
if ($Pr) {
    $item = Read-AbaxGitHub pr view $Pr --repo $repo --json 'number,url,state,headRefOid,mergeCommit,mergedAt,closingIssuesReferences,statusCheckRollup'
    if ($item.number -ne $Pr) { throw 'Номер PR не совпадает' }
    [pscustomobject]@{
        PR = $item.url
        State = $item.state
        Head = $item.headRefOid
        Merge = $item.mergeCommit.oid
        MergedAt = $item.mergedAt
        Closes = ($item.closingIssuesReferences.url -join ', ')
        Checks = ($item.statusCheckRollup | ForEach-Object { "$($_.name ?? $_.context) $($_.conclusion ?? $_.state ?? $_.status)" }) -join ', '
        Pending = 'Сверить Refs, критерии, итоговый diff, тег и фактическую доступность.'
    }
    return
}
$board = Read-AbaxGitHub project item-list 2 --owner MotoIlyuha --format json --limit 100
if ($null -eq $board.totalCount -or $board.items.Count -ne $board.totalCount) {
    throw 'Неполный список Projects. Нужна проверка всех страниц.'
}
$rank = @{ 'Высокий' = 0; 'Обычный' = 1; 'Низкий' = 2 }
$candidates = foreach ($card in $board.items) {
    $issue = $card.content
    if ($issue.repository -cne $repo -or $issue.type -ne 'Issue' -or $card.status -ne 'Готово к работе') { continue }
    if ($issue.url -cne "https://github.com/$repo/issues/$($issue.number)" -or
        @($board.items | Where-Object { $_.content.url -eq $issue.url }).Count -ne 1) {
        throw 'Неоднозначная карточка. Проверьте проект.'
    }
    $info = Read-AbaxGitHub issue view $issue.number --repo $repo --json 'state,url,assignees,comments,closedByPullRequestsReferences'
    if ($info.url -cne $issue.url -or $info.state -ne 'OPEN' -or $info.assignees.Count -or
        $info.closedByPullRequestsReferences.Count -or ($info.comments.body -match 'Беру в работу')) { continue }
    [pscustomobject]@{ Number = $issue.number; Priority = $card.'Приоритет'; Url = $info.url }
}
$candidates | Sort-Object -Stable -Property { $rank[[string]$_.Priority] ?? 3 }
