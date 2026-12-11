export default function Card({ as: Tag = 'section', className = '', children, ...rest }) {
  return (
    <Tag className={`rounded-xl border border-zinc-800 bg-zinc-900/50 ${className}`} {...rest}>
      {children}
    </Tag>
  );
}

export function CardHeader({ title, action, children }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-zinc-800 px-4 py-3 sm:px-5">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-zinc-200">{title}</h2>
        {children}
      </div>
      {action}
    </div>
  );
}
