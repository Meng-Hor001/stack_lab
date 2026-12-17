export function EmptyInventory({ reason, retry }: { reason: string; retry: () => void }) {
  const label = reason + " · Click to refresh";
  return <div className="grid min-h-0 flex-1 place-items-center">
    <button type="button" title={label} aria-label={label} onClick={retry}
      className="plain size-28 rounded-3xl p-0 opacity-45 transition-opacity hover:opacity-100 focus-visible:opacity-100">
      <img src="/icons/mark.svg" className="size-24" alt="StackLab" />
    </button>
  </div>;
}
