interface Stat {
  label: string;
  value: number;
}

export function StatGrid({ stats }: { stats: Stat[] }) {
  return (
    <dl className="grid grid-cols-3 gap-4">
      {stats.map((stat) => (
        <div key={stat.label} className="rounded border border-slate-800 p-3">
          <dt className="text-xs uppercase text-slate-500">{stat.label}</dt>
          <dd className="text-2xl font-mono">{stat.value}</dd>
        </div>
      ))}
    </dl>
  );
}
