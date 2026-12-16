export default function Loading() {
  const colors = [
    "#2435e9",
    "#284de9",
    "#3670e8",
    "#78cde1",
    "#68c4e3",
    "#51afe5",
    "#3c9ae7",
    "#3280e9",
    "#2864eb",
    "#1f4dea",
    "#183be8",
    "#1d32e8",
  ];

  return (
    <div className="workspace-loading" role="status" aria-busy="true">
      <svg
        className="workspace-loading-spinner"
        viewBox="0 0 100 100"
        role="img"
        aria-hidden="true"
        focusable="false"
      >
        <g className="workspace-loading-spinner-ring">
          {colors.map((color, index) => (
            <rect
              key={index}
              x="45"
              y="6"
              width="10"
              height="20"
              rx="5"
              fill={color}
              transform={`rotate(${index * 30} 50 50)`}
            />
          ))}
        </g>
      </svg>
      <span className="workspace-loading-label">Loading your workspace…</span>
    </div>
  );
}
