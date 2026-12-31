// Whether the browser shows a video, found out by trying it. This runs in the page, as workers
// have no <video>, and loads nothing of the converter.
//
// A browser that can't decode a video may still load it and play its sound, and show nothing,
// black or one flat colour. So only a picture with something in it counts. Many videos open in
// black, so one without a picture is asked for others, further on.

// Where to look, as parts of the video.
const PLACES = [0, 0.04, 0.12, 0.25, 0.4, 0.55, 0.7, 0.85];

// How long to wait: for the video to load, for a place in it, and for a picture there.
const LOAD_MS = 15_000;
const PLACE_MS = 5_000;
const PICTURE_MS = 400;
const LOOK_EVERY_MS = 50;

// The picture is looked at in this size.
const WIDTH = 64;
const HEIGHT = 36;
// How much its brightest and its darkest point differ at least, of 255.
const CONTRAST = 24;

// Waits a moment, or until something happens to the video. In a page nobody sees, browsers let
// timers run once a second, later once a minute, but tell of these at once.
const EVENTS = ['loadedmetadata', 'loadeddata', 'canplay', 'seeked', 'timeupdate', 'error'];
const moment = (video: HTMLVideoElement) => new Promise<void>(resolve => {
	const end = () => {
		clearTimeout(timer);
		EVENTS.forEach(event => video.removeEventListener(event, end));
		resolve();
	};
	const timer = setTimeout(end, LOOK_EVERY_MS);
	EVENTS.forEach(event => video.addEventListener(event, end));
});

// One element for all videos: some browsers only let a page have a few decoders, and take their
// time to give one back.
let element: HTMLVideoElement | null = null;
let canvas: HTMLCanvasElement | null = null;

// Whether there is something in the picture the video shows now.
function hasPicture(video: HTMLVideoElement): boolean {
	if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)
		return false;

	if (canvas === null) {
		canvas = document.createElement('canvas');
		canvas.width = WIDTH;
		canvas.height = HEIGHT;
	}
	const context = canvas.getContext('2d', { willReadFrequently: true })!;
	context.clearRect(0, 0, WIDTH, HEIGHT);
	context.drawImage(video, 0, 0, WIDTH, HEIGHT);
	const { data } = context.getImageData(0, 0, WIDTH, HEIGHT);
	let darkest = 255;
	let brightest = 0;
	for (let at = 0; at < data.length; at += 4) {
		if (data[at + 3] < 255)
			return false;
		const light = data[at] * 0.3 + data[at + 1] * 0.59 + data[at + 2] * 0.11;
		darkest = Math.min(darkest, light);
		brightest = Math.max(brightest, light);
	}
	return brightest - darkest >= CONTRAST;
}

async function until(video: HTMLVideoElement, done: () => boolean, ms: number): Promise<boolean> {
	for (const end = performance.now() + ms; !done();) {
		if (performance.now() >= end)
			return false;
		await moment(video);
	}
	return true;
}

// Chromium loads no video in a page nobody sees, unless one has played there before. A picture
// that moves counts as one, and plays there. Elsewhere this does no harm.
async function playPicture(video: HTMLVideoElement): Promise<void> {
	const moving = document.createElement('canvas');
	moving.width = moving.height = 16;
	const context = moving.getContext('2d')!;
	const draw = () => {
		context.fillStyle = context.fillStyle === '#ffffff' ? '#000000' : '#ffffff';
		context.fillRect(0, 0, 16, 16);
	};
	draw();
	const drawing = setInterval(draw, LOOK_EVERY_MS);
	try {
		video.srcObject = moving.captureStream();
		video.play().catch(() => {});
		await until(video, () => video.currentTime > 0, PLACE_MS);
	} catch {
		// A browser that has none of this.
	} finally {
		clearInterval(drawing);
		video.pause();
		video.srcObject = null;
	}
}

// Null when a browser that shows nothing this way may still do so another way.
async function tryIt(video: HTMLVideoElement, url: string, width: number, height: number, playing: boolean): Promise<boolean | null> {
	let failed = false;
	const fail = () => {
		failed = true;
	};
	video.addEventListener('error', fail);
	try {
		video.src = url;
		video.load();
		if (playing)
			video.play().catch(() => {});
		if (!await until(video, () => failed || video.readyState >= HTMLMediaElement.HAVE_METADATA, LOAD_MS) || failed)
			return null;
		// Without a decoder it has no size; a wrong one would be shown stretched.
		if (Math.abs(video.videoWidth - width) > 1 || Math.abs(video.videoHeight - height) > 1)
			return false;

		for (const place of PLACES) {
			if (place > 0) {
				if (!Number.isFinite(video.duration))
					return false;
				video.currentTime = video.duration * place;
			}
			if (!await until(video, () => failed || (!video.seeking && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA), PLACE_MS))
				return null;
			if (await until(video, () => failed || hasPicture(video), PICTURE_MS))
				return failed ? null : true;
		}
		return null;
	} finally {
		video.removeEventListener('error', fail);
		video.pause();
		video.removeAttribute('src');
		video.load();
	}
}

// Whether the browser shows a picture of this video, at this size (as shown, after rotation).
// One video at a time.
export async function showsVideo(video: Blob, width: number, height: number): Promise<boolean> {
	if (element === null) {
		element = document.createElement('video');
		element.muted = true;
		element.playsInline = true;
		element.preload = 'auto';
		element.setAttribute('aria-hidden', 'true');
		element.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
	}
	// WebKit hands out no picture of a video outside the page.
	document.body.append(element);
	const url = URL.createObjectURL(video.type === 'video/mp4' ? video : video.slice(0, video.size, 'video/mp4'));
	try {
		for (;;) {
			// Browsers may show nothing in a page nobody sees. What fails there says nothing.
			let hidden = document.hidden;
			const look = () => {
				hidden ||= document.hidden;
			};
			document.addEventListener('visibilitychange', look);
			try {
				if (hidden)
					await playPicture(element);
				// Some browsers, on phones, load no picture before the video plays.
				const shown = await tryIt(element, url, width, height, false) ?? await tryIt(element, url, width, height, true);
				if (shown)
					return true;
			} finally {
				document.removeEventListener('visibilitychange', look);
			}
			if (!hidden)
				return false;
			while (document.hidden)
				await new Promise<void>(resolve => document.addEventListener('visibilitychange', () => resolve(), { once: true }));
		}
	} finally {
		URL.revokeObjectURL(url);
		element.remove();
	}
}
