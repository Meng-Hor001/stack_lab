import hashlib, os, shutil, sqlite3, subprocess, sys, time
from pathlib import Path
assert os.environ.get('GITHUB_ACTIONS') == 'true' and os.environ['RUNNER_ENVIRONMENT']=='github-hosted'
kind, suffix = sys.argv[1:]
home = Path.home()
temp = Path(os.environ['RUNNER_TEMP'])
data = (Path(os.environ['APPDATA']) if kind=='nsis' else home/'Library/Application Support' if kind=='mac' else home/'.local/share')/'dev.stacklab.desktop'
db = data/'workspaces.sqlite3'
assert not db.exists()
def run(*args):
    subprocess.run(args, check=True, timeout=150)
def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()
def install(file):
    if kind=='nsis':
        run(file, '/S')
        return Path(os.environ['LOCALAPPDATA'])/'StackLab/stacklab.exe'
    if kind=='deb':
        run('sudo','apt-get','install','-y',file)
        return Path('/usr/bin/stacklab')
    if kind=='mac':
        mount=temp/'mounted'
        run('hdiutil','attach','-nobrowse','-mountpoint',mount,file)
        app=temp/'StackLab.app'
        try:
            if app.exists():
                app.rename(temp/'old.app')
            run('ditto',mount/'StackLab.app',app)
            run('codesign','--verify','--deep','--strict',app)
        finally:
            run('hdiutil','detach',mount)
        return app/'Contents/MacOS/stacklab'
    app=temp/'StackLab.AppImage'
    shutil.copyfile(file,app)
    app.chmod(0o755)
    os.environ['APPIMAGE_EXTRACT_AND_RUN']='1'
    return app
def launch(app):
    run(app,'--check-workflow','fixtures/workflows/orders.json')
    proc=subprocess.Popen([app])
    try:
        for _ in range(60):
            assert proc.poll() is None
            if db.exists() and db.stat().st_size:
                break
            time.sleep(1)
        time.sleep(6)
        assert proc.poll() is None and db.is_file()
    finally:
        proc.terminate()
        proc.wait(timeout=20)
old,=Path('old').resolve().rglob('*.'+suffix)
new,=Path('candidate').resolve().rglob('*.'+suffix)
assert digest(old)+'  '+old.name in Path('old/SHA256SUMS').read_text()
app=install(old)
launch(app)
with sqlite3.connect(db) as conn:
    conn.execute("UPDATE workspaces SET name='Upgrade fixture' WHERE id=(SELECT workspace_id FROM selection WHERE slot=1)")
    rows=conn.execute('SELECT * FROM workspaces').fetchall()
    assert rows and rows[0][1]=='Upgrade fixture'
conn.close()
before=digest(app)
if kind=='deb':
    result=subprocess.run(['sudo','apt-get','--assume-no','install',new])
    assert result.returncode and digest(app)==before
    print('Declined apt transaction left old binary intact')
    launch(app)
app=install(new)
assert digest(app)!=before
launch(app)
with sqlite3.connect(db) as conn:
    assert conn.execute('PRAGMA integrity_check').fetchone()==('ok',)
    assert conn.execute('SELECT * FROM workspaces').fetchall()==rows
    assert conn.execute('SELECT workspace_id FROM selection').fetchone()==(rows[0][0],)
print(kind,'workspace and selection survived upgrade')
