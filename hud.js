const clockEl = document.getElementById("clock");
const dateLine = document.getElementById("dateLine");

function pad(n) {
  return String(n).padStart(2, "0");
}

function tickClock() {
  const d = new Date();
  const h = pad(d.getHours());
  const m = pad(d.getMinutes());
  const s = pad(d.getSeconds());
  clockEl.textContent = `${h}:${m}:${s}`;

  const months = [
    "JAN",
    "FEB",
    "MAR",
    "APR",
    "MAY",
    "JUN",
    "JUL",
    "AUG",
    "SEP",
    "OCT",
    "NOV",
    "DEC",
  ];
  dateLine.textContent = `${
    months[d.getMonth()]
  } ${d.getDate()} ${d.getFullYear()}`;
}

tickClock();
setInterval(tickClock, 250);
