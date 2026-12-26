export function SkeletonList(props: { count?: number; label: string }) {
  const n = props.count ?? 3;
  return (
    <div class="skeleton-list" role="status" aria-label={props.label}>
      <span class="sr-only">{props.label}</span>
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} class="skeleton-card" aria-hidden="true">
          <div class="skeleton-line w-30" />
          <div class="skeleton-line w-60" />
          <div class="skeleton-line w-90" />
        </div>
      ))}
    </div>
  );
}
