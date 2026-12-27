export function LabLink() {
  return (
    <a className="dit-lab" href="https://dit-lab.jp/" target="_blank" rel="noopener noreferrer" aria-label="DIT-Lab（新しいタブで開く）">
      <img src={`${import.meta.env.BASE_URL}dit-lab.png`} alt="" />
    </a>
  )
}
