import sharp from "sharp";
const svg = new URL("./icon.svg", import.meta.url);
for (const [size, name] of [[180, "src/app/apple-icon.png"], [192, "public/icon-192.png"], [512, "public/icon-512.png"], [32, "src/app/icon.png"]]) {
  await sharp(svg.pathname).resize(size, size).png().toFile(name);
}
console.log("ok");
