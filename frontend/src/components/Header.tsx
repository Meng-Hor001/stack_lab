import { demo } from "../inventory";

type Props = {
  server: string;
  busy: boolean;
  onRefresh: () => void;
};

export function Header({ server, busy, onRefresh }: Props) {
  return (
    <header className="col-span-full flex items-center gap-4 border-b border-line bg-panel px-4">
      <img src="/icons/mark.svg" alt="" />
      <strong className="mr-24 text-lg max-[1191px]:mr-0">StackLab</strong>
      <span className="border-r border-edge pr-6 max-[1191px]:hidden">
        Development <img src="/icons/chevron.svg" alt="" />
      </span>
      <span title={server}>
        <img src="/icons/server.svg" alt="" />
        Local Docker <img src="/icons/chevron.svg" alt="" />
      </span>
      <span className={server ? "text-mint" : "text-danger"}>
        <img src="/icons/connected.svg" alt="" />
        {server ? "Connected" : busy ? "Connecting" : "Disconnected"}
      </span>
      <small className="ml-[18px] rounded border border-line bg-raised px-[9px] py-px text-soft text-[12px]">{demo ? "Demo" : "Live"}</small>
      <button
        className="ml-auto"
        disabled={busy}
        onClick={onRefresh}
      >
        <img src="/icons/refresh.svg" alt="" />
        {busy ? "Working…" : "Refresh"}
      </button>
    </header>
  );
}
