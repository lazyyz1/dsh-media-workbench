export function SavedDetails({ proof }) {
  const x = proof.details
  if (!x) return null
  return (
    <section className="saved-context">
      <h3>发布和复盘记录</h3>
      <p>{x.line}</p>
      {x.script && (
        <details>
          <summary>看选题稿</summary>
          <p>{x.script}</p>
        </details>
      )}
      {x.points?.map((point, i) => (
        <p key={i}>
          {point.at}　{point.text}
        </p>
      ))}
      {x.sourceNote && <p>{x.sourceNote}</p>}
    </section>
  )
}
