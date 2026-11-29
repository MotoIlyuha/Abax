# Временная книга для проверки настоящего системного буфера Excel.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$excel = New-Object -ComObject Excel.Application
$excel.DisplayAlerts = $false
try {
  $book = $excel.Workbooks.Add()
  $sheet = $book.Worksheets.Item(1)
  $sheet.Range('A1').NumberFormat = '@'
  $sheet.Range('A1').Value2 = '00123'
  $sheet.Range('B1').Formula = '=10+5'
  $sheet.Range('C1').Formula = '=0.25'
  $sheet.Range('C1').NumberFormat = '0%'
  $sheet.Range('D1').Formula = '=DATE(2026,11,29)'
  $year = $excel.International(19)
  $month = $excel.International(20)
  $day = $excel.International(21)
  $sheet.Range('D1').NumberFormatLocal = ($year * 4) + '-' + ($month * 2) + '-' + ($day * 2)
  $sheet.Range('D1').EntireColumn.ColumnWidth = 20
  $sheet.Range('A2').Value2 = "Стоимость`nруб."
  [void]$sheet.Range('B2:C2').Merge()
  $sheet.Range('B2').Value2 = 'Итого'
  $sheet.Range('B2').Interior.Color = 65535
  [void]$sheet.Range('A1:E2').Copy()
  [Console]::WriteLine('READY')
  if ([Console]::ReadLine() -eq 'paste') {
    $dest = $book.Worksheets.Add()
    [void]$dest.Range('A1').Select()
    [void]$dest.Paste()
    [Console]::WriteLine((@{
      code = $dest.Range('A1').Text
      result = $dest.Range('B1').Text
      fill = [int]$dest.Range('B2').Interior.Color
      date = $dest.Range('D1').Text
      percent = $dest.Range('C1').Text
      multiline = $dest.Range('A2').Value2
      merged = [bool]$dest.Range('B2:C2').MergeCells
      total = $dest.Range('B2').Text
    } | ConvertTo-Json -Compress))
  }
} finally {
  if ($book) { $book.Close($false) }
  $excel.Quit()
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($excel)
}
