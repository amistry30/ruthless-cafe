// Bad on purpose: a pop-up nobody asked for, and a menu button with no name.
document.querySelector(".burger").onclick = () => document.querySelector("nav").classList.toggle("open");
const news = document.querySelector("#news");
if (news) { setTimeout(() => { news.style.display = "flex"; }, 4000); news.querySelector("span").onclick = () => news.remove(); }
document.querySelectorAll("form").forEach((f) => f.addEventListener("submit", (e) => { e.preventDefault(); f.querySelector("button").textContent = "Sent"; }));
