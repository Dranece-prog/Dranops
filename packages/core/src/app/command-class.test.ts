import { describe, expect, it } from 'vitest';

import { classifyCommand } from './command-class.js';

describe('classifyCommand', () => {
  const reads = [
    'tail -n 200 /var/log/app/worker.log',
    'grep -i error /var/log/syslog | tail -50',
    'journalctl -u app --since "1 hour ago" --no-pager',
    'systemctl status app',
    'docker ps -a',
    'docker logs --tail 100 app',
    'kubectl get pods -n shop',
    'kubectl describe pod api-7d9f8b6c4-x2k9p',
    'ps aux | grep worker',
    'df -h',
    'free -m',
    'ls -la /srv/app',
    'cat /etc/os-release',
    'curl -s http://localhost:8080/health',
    'psql -c "SELECT count(*) FROM orders WHERE state = \'pending\'"',
    'mysql -e "SHOW PROCESSLIST"',
    'git log --oneline -5',
    'git status',
    'find /srv/app -name "*.log" -mtime -1',
    'uptime',
    'echo $PATH',
    'Get-Content C:\\logs\\app.log -Tail 50',
    'Get-Service app',
  ];

  const writes = [
    'systemctl restart app',
    'sudo systemctl stop worker',
    'rm -rf /tmp/cache',
    'rm /srv/app/lock',
    'mv a b',
    'cp config.yml config.yml.bak',
    'kill -9 4242',
    'pkill worker',
    'docker restart app',
    'docker rm -f app',
    'kubectl delete pod api-7d9f8b6c4-x2k9p',
    'kubectl scale deploy api --replicas=0',
    'kubectl apply -f deploy.yml',
    'psql -c "UPDATE orders SET state = \'paid\' WHERE id = 42"',
    'psql -c "DELETE FROM sessions"',
    'mysql -e "DROP TABLE cache"',
    'echo 1 > /proc/sys/vm/drop_caches',
    'echo line >> notes.txt',
    'sed -i "s/a/b/" config.yml',
    'chmod 600 key',
    'chown app:app /srv/app',
    'apt-get install -y jq',
    'git reset --hard origin/main',
    'git push origin main',
    'truncate -s 0 app.log',
    'tee /etc/app.conf < new.conf',
    'reboot',
    'crontab -r',
    'Restart-Service app',
    'Remove-Item C:\\temp\\cache -Recurse',
    'Stop-Process -Name worker',
    'curl -X POST http://localhost:8080/admin/flush',
    'redis-cli FLUSHALL',
    'npm install',
  ];

  it.each(reads)('reads: %s', (command) => {
    expect(classifyCommand(command)).toBe('read');
  });

  it.each(writes)('writes: %s', (command) => {
    expect(classifyCommand(command)).toBe('write');
  });

  it('counts a command as writing when any part of it writes', () => {
    expect(classifyCommand('ls /srv && rm -rf /srv/app/tmp')).toBe('write');
    expect(classifyCommand('cat a.log; systemctl restart app')).toBe('write');
    expect(classifyCommand('grep x a.log | tee out.txt')).toBe('write');
  });

  it('keeps a redirection to nowhere a read', () => {
    expect(classifyCommand('grep error app.log 2>/dev/null')).toBe('read');
    expect(classifyCommand('ls /missing 2>&1')).toBe('read');
  });

  it('counts a command it does not know as writing: the highlight errs on caution', () => {
    expect(classifyCommand('./maintenance.sh')).toBe('write');
    expect(classifyCommand('frobnicate --now')).toBe('write');
  });
});
