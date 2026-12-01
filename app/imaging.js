// Operações de imagem (baseadas nas funções do JS Paint clássico, reescritas).

export function makeCanvas(w, h) {
	const c = document.createElement("canvas");
	c.width = Math.max(1, Math.round(w));
	c.height = Math.max(1, Math.round(h));
	return c;
}

export function ctx2d(c) {
	return c.getContext("2d", { willReadFrequently: true });
}

export function cloneCanvas(src) {
	const c = makeCanvas(src.width, src.height);
	ctx2d(c).drawImage(src, 0, 0);
	return c;
}

const parser = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
export function toRGBA(color) {
	parser.clearRect(0, 0, 1, 1);
	parser.fillStyle = "#000";
	parser.fillStyle = color;
	parser.fillRect(0, 0, 1, 1);
	return [...parser.getImageData(0, 0, 1, 1).data];
}

export function rgbToHex(r, g, b) {
	return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}

// Balde de tinta: preenchimento por linhas de varredura, com tolerância.
export function floodFill(ctx, sx, sy, color, tolerance = 0) {
	const { width: w, height: h } = ctx.canvas;
	if (sx < 0 || sy < 0 || sx >= w || sy >= h) return false;
	const img = ctx.getImageData(0, 0, w, h);
	const d = img.data;
	const [fr, fg, fb, fa] = toRGBA(color);
	const i0 = (sy * w + sx) * 4;
	const sr = d[i0], sg = d[i0 + 1], sb = d[i0 + 2], sa = d[i0 + 3];
	if (sr === fr && sg === fg && sb === fb && sa === fa) return false;
	const tol = tolerance * 4;
	const seen = new Uint8Array(w * h);
	const match = (p) => {
		if (seen[p]) return false;
		const i = p * 4;
		if (tol === 0) return d[i] === sr && d[i + 1] === sg && d[i + 2] === sb && d[i + 3] === sa;
		return Math.abs(d[i] - sr) + Math.abs(d[i + 1] - sg) + Math.abs(d[i + 2] - sb) + Math.abs(d[i + 3] - sa) <= tol;
	};
	const paint = (p) => {
		const i = p * 4;
		d[i] = fr; d[i + 1] = fg; d[i + 2] = fb; d[i + 3] = fa;
		seen[p] = 1;
	};
	const stack = [sx, sy];
	while (stack.length) {
		const y0 = stack.pop();
		const x = stack.pop();
		let y = y0;
		while (y >= 0 && match(y * w + x)) y--;
		y++;
		let left = false, right = false;
		while (y < h && match(y * w + x)) {
			paint(y * w + x);
			if (x > 0) {
				const m = match(y * w + x - 1);
				if (m && !left) { stack.push(x - 1, y); left = true; } else if (!m) left = false;
			}
			if (x < w - 1) {
				const m = match(y * w + x + 1);
				if (m && !right) { stack.push(x + 1, y); right = true; } else if (!m) right = false;
			}
			y++;
		}
	}
	ctx.putImageData(img, 0, 0);
	return true;
}

export function flip(src, horizontal) {
	const c = makeCanvas(src.width, src.height);
	const x = ctx2d(c);
	if (horizontal) { x.translate(c.width, 0); x.scale(-1, 1); }
	else { x.translate(0, c.height); x.scale(1, -1); }
	x.drawImage(src, 0, 0);
	return c;
}

export function rotate(src, degrees) {
	const quarter = ((degrees % 360) + 360) % 360;
	const swap = quarter === 90 || quarter === 270;
	const c = makeCanvas(swap ? src.height : src.width, swap ? src.width : src.height);
	const x = ctx2d(c);
	x.translate(c.width / 2, c.height / 2);
	x.rotate((quarter * Math.PI) / 180);
	x.drawImage(src, -src.width / 2, -src.height / 2);
	return c;
}

export function resample(src, w, h, smooth = true) {
	const c = makeCanvas(w, h);
	const x = ctx2d(c);
	x.imageSmoothingEnabled = smooth;
	x.imageSmoothingQuality = "high";
	x.drawImage(src, 0, 0, c.width, c.height);
	return c;
}

// Inclinação em graus (horizontal e vertical), como no Paint.
export function skew(src, degX, degY, background) {
	const tx = Math.tan((degX * Math.PI) / 180);
	const ty = Math.tan((degY * Math.PI) / 180);
	const w = Math.round(src.width + Math.abs(tx) * src.height);
	const h = Math.round(src.height + Math.abs(ty) * src.width);
	const c = makeCanvas(w, h);
	const x = ctx2d(c);
	if (background) { x.fillStyle = background; x.fillRect(0, 0, w, h); }
	x.transform(1, ty, tx, 1, tx < 0 ? -tx * src.height : 0, ty < 0 ? -ty * src.width : 0);
	x.drawImage(src, 0, 0);
	return c;
}

export function invert(src) {
	const c = cloneCanvas(src);
	const x = ctx2d(c);
	const img = x.getImageData(0, 0, c.width, c.height);
	const d = img.data;
	for (let i = 0; i < d.length; i += 4) { d[i] = 255 - d[i]; d[i + 1] = 255 - d[i + 1]; d[i + 2] = 255 - d[i + 2]; }
	x.putImageData(img, 0, 0);
	return c;
}

export function grayscale(src) {
	const c = cloneCanvas(src);
	const x = ctx2d(c);
	const img = x.getImageData(0, 0, c.width, c.height);
	const d = img.data;
	for (let i = 0; i < d.length; i += 4) {
		const v = Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
		d[i] = d[i + 1] = d[i + 2] = v;
	}
	x.putImageData(img, 0, 0);
	return c;
}

// Torna transparentes os pixels de uma cor (seleção transparente).
export function keyOut(canvas, color) {
	const [r, g, b] = toRGBA(color);
	const x = ctx2d(canvas);
	const img = x.getImageData(0, 0, canvas.width, canvas.height);
	const d = img.data;
	for (let i = 0; i < d.length; i += 4) {
		if (d[i] === r && d[i + 1] === g && d[i + 2] === b) d[i + 3] = 0;
	}
	x.putImageData(img, 0, 0);
}

export function loadImage(src) {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error("Não foi possível abrir a imagem."));
		img.src = src;
	});
}

export async function blobToCanvas(blob) {
	const url = URL.createObjectURL(blob);
	try {
		const img = await loadImage(url);
		const c = makeCanvas(img.naturalWidth, img.naturalHeight);
		ctx2d(c).drawImage(img, 0, 0);
		return c;
	} finally {
		URL.revokeObjectURL(url);
	}
}

export function canvasToBlob(canvas, type = "image/png", quality = 0.92) {
	return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}
