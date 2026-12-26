import { after, before } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { app } from '../../server.js';

// Supertest 对 Express 函数默认 listen(0)，随后访问 127.0.0.1。
// macOS 上通配监听与 IPv4 回环监听可能共用端口，请求会落到另一个服务。
// 每个测试文件复用一个显式绑定的回环端口，等待绑定成功再发请求。
export const httpServer = createServer(app);

before(async () => {
  httpServer.listen(0, '127.0.0.1');
  await once(httpServer, 'listening');
});

after(async () => {
  if (!httpServer.listening) return;
  const closed = once(httpServer, 'close');
  httpServer.close();
  await closed;
});
