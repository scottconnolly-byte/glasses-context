var http = require('http');
var fs = require('fs');
var path = require('path');

var PORT = process.env.PORT || 3000;

var mime = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.png': 'image/png',
};

http.createServer(function(req, res) {
  var filePath = '.' + (req.url === '/' ? '/index.html' : req.url.split('?')[0]);
  var ext = path.extname(filePath);
  fs.readFile(filePath, function(err, content) {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    res.end(content);
  });
}).listen(PORT, function() {
  console.log('Display app running at http://localhost:' + PORT);
});
