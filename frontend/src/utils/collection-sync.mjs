export function batchSummary(batch) {
  const tasks = batch.tasks || []
  return {
    batchId: batch.batchId, status: batch.status,
    keywords: tasks.map(task => task.keyword).filter(Boolean),
    totalItems: tasks.length,
    successItems: tasks.filter(task => task.status === 'COMPLETED').length,
    failedItems: tasks.filter(task => ['FAILED', 'CANCELLED'].includes(task.status)).length,
    ingestedCount: tasks.reduce((n, task) => n + (Number(task.ingestedCount) || 0), 0),
    errorMessage: tasks.find(task => task.error)?.error || '',
    taskDetails: tasks
  }
}


export function mergeCollectionJobs(keywordRows, crawlRows, batch) {
  const rows = keywordRows.map(row => ({ ...row }))
  if (batch?.batchId) {
    const matched = rows.find(row => row.batchId === batch.batchId ||
      (batch.serverJobId != null && String(row.id) === String(batch.serverJobId)))
    if (matched) Object.assign(matched, batchSummary(batch))
    else rows.unshift({
      rowKey: `local-${batch.batchId}`, rowKind: 'local-batch', id: batch.batchId,
      name: `浏览器批次 · ${batch.site || 'US'}`, platform: 'AMAZON',
      createdAt: batch.createdAt, ...batchSummary(batch)
    })
  }
  return [...rows, ...crawlRows.map(job => ({ ...job, rowKey: `crawl-${job.id}`, rowKind: 'crawl' }))]
    .sort((a, b) => (new Date(b.createdAt || 0).getTime() || 0) - (new Date(a.createdAt || 0).getTime() || 0))
}
