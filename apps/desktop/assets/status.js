const query = new URLSearchParams(location.search)
if (query.has('title')) {
  document.getElementById('title').textContent = query.get('title')
  document.getElementById('text').textContent = query.get('text')
  document.getElementById('actions').hidden = !query.has('failed')
}
