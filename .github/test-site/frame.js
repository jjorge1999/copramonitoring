// Test copy only: shows the app at a phone's width inside a frame (see frame.html).
const q = new URLSearchParams(location.search);
const f = document.getElementById('f');
f.style.width = (Number(q.get('w')) || 390) + 'px';
f.style.height = q.get('h') ? Number(q.get('h')) + 'px' : '100vh';
f.src = q.get('path') || '/';
