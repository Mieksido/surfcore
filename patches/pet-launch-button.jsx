    /* 桌宠启动按钮（插件首页）：0.8.11 没有桌宠页，这里直接调 Host 的启动器。
       三态：未配置 / 可启动 / 运行中。点击后重新拉状态。 */
    function PetLaunchButton() {
      const [state, setState] = useState(null);
      const [busy, setBusy] = useState(false);
      const [note, setNote] = useState(null);
      const mounted = useRef(true);
      useEffect(() => () => { mounted.current = false; }, []);

      const readStatus = async () => {
        try {
          const res = await fetch('/surfcore-api/pet/status', { credentials: 'same-origin', cache: 'no-store' });
          const data = await res.json();
          if (mounted.current && data?.ok) setState(data);
          return data;
        } catch { return null; }
      };

      useEffect(() => { readStatus(); }, []);

      const act = async (path, label) => {
        if (busy) return;
        setBusy(true); setNote(null);
        try {
          const res = await fetch(path, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json' }, body: '{}',
          });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data?.ok) setNote({ ok: false, text: data?.error?.message || (label + '未完成') });
          else setNote({ ok: true, text: label + '完成' });
          await readStatus();
        } catch (error) {
          setNote({ ok: false, text: String(error?.message || error) });
        } finally { if (mounted.current) setBusy(false); }
      };

      const running = Boolean(state?.pet?.running);
      const ready = Boolean(state?.ready);
      const problems = state?.problems || [];
      const label = busy ? '处理中…' : running ? '桌宠运行中' : !state ? '桌宠…' : ready ? '启动桌宠' : '桌宠未配置';
      const title = problems.length ? problems.join('；') : running ? '点击停止桌宠' : '启动桥接服务和桌宠窗口';

      if (!state) return null;
      return h(React.Fragment, null,
        h('button', {
          type: 'button', className: 'sc-btn sc-version-trigger',
          disabled: busy || (!running && !ready), title,
          onClick: () => act(running ? '/surfcore-api/pet/stop' : '/surfcore-api/pet/launch', running ? '停止桌宠' : '启动桌宠'),
        }, label),
        note && h('div', {
          role: 'status',
          style: { position: 'absolute', top: '100%', right: 0, marginTop: 6, width: 240, textAlign: 'right',
            fontSize: 11, lineHeight: 1.55, color: note.ok ? '#86efac' : '#fca5a5', textShadow: '0 1px 4px rgba(0,0,0,.9)' },
        }, note.text));
    }

