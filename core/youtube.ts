import axios from 'axios';
import { createDecipheriv } from 'node:crypto';

import { YouFetch } from './youfetch.ts';

const TIMEOUT_360 = 45000;
const TIMEOUT_720 = 45000;

export class Youtube {
	#creator = 'Nijuxi - Bōwie Stōhl';
	#baseUrl = 'https://save-tube.com';
	#pageUrl = `${this.#baseUrl}/youtube-video-downloader/`;
	#randomCdnUrl = 'https://media.savetube.vip/api/random-cdn';
	#userAgent = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
	#timeout360;
	#timeout720;
	#downloadTimeout;
	#retries;
	#http;
	#sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

	constructor({ timeout360 = TIMEOUT_360, timeout720 = TIMEOUT_720, downloadTimeout = 120000, retries = 8, userAgent = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' } = {}) {
		this.#timeout360 = timeout360;
		this.#timeout720 = timeout720;
		this.#downloadTimeout = downloadTimeout;
		this.#retries = retries;
		this.#userAgent = userAgent;

		this.#http = axios.create({
			timeout: Math.max(timeout360, timeout720),
			maxRedirects: 5,
			headers: {
				'content-type': 'application/json',
				accept: 'application/json, text/plain, */*',
				'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
				origin: this.#baseUrl,
				referer: `${this.#baseUrl}/youtube-video-downloader/`,
				'user-agent': this.#userAgent,
				'sec-ch-ua': '"Chromium";v="141", "Not?A_Brand";v="8"',
				'sec-ch-ua-mobile': '?1',
				'sec-ch-ua-platform': '"Android"',
				'sec-fetch-dest': 'empty',
				'sec-fetch-mode': 'cors',
				'sec-fetch-site': 'cross-site',
			},
		});
	}

	#timeoutError() {
		return new Error('SaveTube process exceeded its time limit');
	}

	#remaining(deadline, maximum = Infinity) {
		const remaining = deadline - Date.now();

		if (remaining <= 0) {
			throw this.#timeoutError();
		}

		return Math.max(1, Math.min(remaining, maximum));
	}

	async #withTimeout(operation, deadline, onTimeout?: any): Promise<any> {
		const remaining = this.#remaining(deadline);

		let timer;

		const timeout = new Promise((_, reject) => {
			timer = setTimeout(() => {
				try {
					onTimeout?.();
				} catch {}

				reject(this.#timeoutError());
			}, remaining);
		});

		try {
			return await Promise.race([Promise.resolve().then(operation), timeout]);
		} finally {
			clearTimeout(timer);
		}
	}

	async #wait(ms, deadline) {
		const remaining = this.#remaining(deadline);

		await this.#sleep(Math.min(ms, remaining));

		this.#remaining(deadline);
	}

	#killCheck(error, deadline) {
		if (Date.now() >= deadline) {
			throw this.#timeoutError();
		}

		if (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT') {
			throw error;
		}
	}

	#nUrl(url = '') {
		try {
			const raw = String(url || '').trim();

			if (!raw) {
				throw new Error('Video URL is empty');
			}

			if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) {
				return `https://www.youtube.com/watch?v=${raw}`;
			}

			const parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);

			const host = parsed.hostname.toLowerCase();
			let videoId = null;

			if (host === 'youtu.be') {
				videoId = parsed.pathname.split('/').filter(Boolean)[0];
			} else if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com')) {
				videoId = parsed.searchParams.get('v');

				if (!videoId) {
					const match = parsed.pathname.match(/\/(?:shorts|embed|live|v)\/([^/?]+)/);

					videoId = match?.[1] || null;
				}
			}

			if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
				throw new Error('Invalid YouTube video ID');
			}

			return `https://www.youtube.com/watch?v=${videoId}`;
		} catch (error) {
			throw new Error(`URL normalization failed: ${error.message}`);
		}
	}

	#getVideoId(url) {
		const match = String(url).match(/[?&]v=([a-zA-Z0-9_-]{11})/);

		if (!match?.[1]) {
			throw new Error('Unable to extract YouTube video ID');
		}

		return match[1];
	}

	#normalizeQuality(value, targetQuality) {
		const clean = String(value ?? '')
			.trim()
			.toLowerCase();
		const quality = String(targetQuality).replace(/p$/i, '');

		if (!clean) {
			return false;
		}

		if (clean === quality || clean === `${quality}p`) {
			return true;
		}

		return new RegExp(`(?:^|[^0-9])${quality}p?(?:$|[^0-9])`, 'i').test(clean);
	}

	#qualityFallbacks(quality) {
		if (quality === 720) {
			return [720, 360, 480];
		}

		return [360, 480];
	}

	#decrypt(encrypted, key) {
		const buffer = Buffer.from(encrypted, 'base64');

		if (buffer.length <= 16) {
			throw new Error('SaveTube encrypted response is incomplete');
		}

		const iv = buffer.subarray(0, 16);

		const decipher = createDecipheriv('aes-128-cbc', key, iv);

		const decrypted = Buffer.concat([decipher.update(buffer.subarray(16)), decipher.final()]).toString('utf8');

		return JSON.parse(decrypted);
	}

	async #getText(url, deadline, options: any = {}) {
		const response = await this.#http.get(url, {
			...options,
			timeout: this.#remaining(deadline, options.timeout ?? this.#timeout360),
			responseType: 'text',
		});

		this.#remaining(deadline);

		if (typeof response.data !== 'string') {
			throw new Error(`Invalid text response from ${url}`);
		}

		return response.data;
	}

	async #jfetch(url, body, deadline) {
		const config = {
			timeout: this.#remaining(deadline, this.#timeout360),
			headers: {
				'content-type': 'application/json',
				accept: 'application/json, text/plain, */*',
			},
		};

		const response = body ? await this.#http.post(url, body, config) : await this.#http.get(url, config);

		this.#remaining(deadline);

		return response.data;
	}

	async #fetchKey(deadline) {
		const html = await this.#getText(this.#pageUrl, deadline, {
			headers: {
				referer: `${this.#baseUrl}/`,
				'cache-control': 'no-cache',
			},
		});

		const chunkPath = html.match(/src="(\/_next\/static\/chunks\/558-[^"]+\.js)"/)?.[1] || html.match(/src="(\/_next\/static\/chunks\/[^\"]*558[^\"]*\.js)"/)?.[1];

		if (!chunkPath) {
			throw new Error('SaveTube chunk 558 was not found');
		}

		const chunkUrl = new URL(chunkPath, `${this.#baseUrl}/`).toString();

		const js = await this.#getText(chunkUrl, deadline);

		const stringTable = js.match(/function p\(\)\{let e=\[([^\]]+)\]/)?.[1] || '';

		const values = [...stringTable.matchAll(/"([^"]*)"/g)].map(match => match[1]);

		if (values.length < 10) {
			throw new Error('SaveTube string table could not be extracted');
		}

		const checkValue = Number(js.match(/if\((\d+)===e\)/)?.[1]);

		const expression = js.match(/e=(-parseInt\(a\(\d+\)\)[^;]+?)(?:;if\(\d+===e\))/)?.[1] || '-parseInt(a(469))/1*(parseInt(a(451))/2)+-parseInt(a(466))/3*(parseInt(a(455))/4)+-parseInt(a(465))/5*(parseInt(a(474))/6)+-parseInt(a(450))/7+-parseInt(a(468))/8+parseInt(a(454))/9+-parseInt(a(452))/10*(-parseInt(a(471))/11)';

		if (!Number.isFinite(checkValue) || !checkValue) {
			throw new Error('SaveTube obfuscation pattern has changed');
		}

		const identifiers = expression.match(/[A-Za-z_$][\w$]*/g) || [];

		if (!/^[\s0-9A-Za-z_()+*/-]+$/.test(expression) || identifiers.some(identifier => !['a', 'parseInt'].includes(identifier))) {
			throw new Error('SaveTube decryption expression contains unsupported characters');
		}

		const rotated = [...values];
		let validRotation = false;

		for (let index = 0; index < rotated.length; index++) {
			this.#remaining(deadline);

			const getValue = position => rotated[position - 450];

			try {
				if (Function('a', `return ${expression}`)(getValue) === checkValue) {
					validRotation = true;
					break;
				}
			} catch {}

			rotated.push(rotated.shift());
		}

		if (!validRotation) {
			throw new Error('SaveTube obfuscated string table could not be validated');
		}

		const getValue = position => rotated[position - 450];

		const keyHex = `C5D58EF67A${getValue(456)}${getValue(464)}12`;

		if (!/^[0-9A-Fa-f]{32}$/.test(keyHex)) {
			throw new Error(`SaveTube returned an invalid decryption key: ${keyHex}`);
		}

		return Buffer.from(keyHex, 'hex');
	}

	async #randomCdn(deadline) {
		const response = await this.#jfetch(this.#randomCdnUrl, null, deadline);

		if (!response?.cdn || typeof response.cdn !== 'string') {
			throw new Error('SaveTube did not return an available CDN');
		}

		return response.cdn;
	}

	async #getInfo(url, key, deadline, tries = this.#retries) {
		let lastError;

		for (let attempt = 0; attempt < tries; attempt++) {
			this.#remaining(deadline);

			try {
				const cdn = await this.#randomCdn(deadline);

				const response = await this.#jfetch(`https://${cdn}/v2/info`, { url }, deadline);

				if (response?.status && response.data) {
					const data = this.#decrypt(response.data, key);

					data._cdn = cdn;

					return data;
				}

				lastError = response?.message || 'SaveTube could not retrieve video information';
			} catch (error) {
				if (Date.now() >= deadline) {
					throw this.#timeoutError();
				}

				lastError = error?.message || String(error);
			}

			if (attempt < tries - 1) {
				await this.#wait(400 + attempt * 350, deadline);
			}
		}

		this.#remaining(deadline);

		throw new Error(lastError || 'SaveTube could not retrieve video information');
	}

	async #resolveFormat(data, targetQuality, deadline) {
		const formats = Array.isArray(data?.video_formats) ? data.video_formats : [];

		if (!formats.length) {
			throw new Error('SaveTube returned no available video formats');
		}

		const format = formats.find(item => {
			const quality = item?.quality;
			const label = item?.label;
			const resolution = item?.resolution;

			const width = Number(item?.width) || 0;
			const height = Number(item?.height) || 0;

			return this.#normalizeQuality(quality, targetQuality) || this.#normalizeQuality(label, targetQuality) || this.#normalizeQuality(resolution, targetQuality) || width === targetQuality || height === targetQuality;
		});

		if (!format) {
			throw new Error(`${targetQuality}p is not available for this video`);
		}

		if (!data.key) {
			throw new Error('SaveTube did not provide the download key');
		}

		const cdn = data._cdn || (await this.#randomCdn(deadline));

		const quality = String(format.quality ?? targetQuality).replace(/p$/i, '');

		const payload = {
			...(data.id ? { id: data.id } : {}),
			downloadType: 'video',
			quality,
			key: data.key,
		};

		const response = await this.#jfetch(`https://${cdn}/download`, payload, deadline);

		const downloadUrl = response?.data?.downloadUrl;

		if (!downloadUrl) {
			throw new Error(response?.message || `SaveTube could not generate the ${targetQuality}p download URL`);
		}

		let parsedUrl;

		try {
			parsedUrl = new URL(downloadUrl);
		} catch {
			throw new Error('SaveTube returned an invalid download URL');
		}

		if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
			throw new Error('SaveTube returned an unsupported download URL protocol');
		}

		return {
			...format,
			downloadUrl: parsedUrl.toString(),
		};
	}

	async #fetchBuffer(url, deadline) {
		if (!url) {
			throw new Error('SaveTube download URL is missing');
		}

		const response = await this.#http.get(url, {
			responseType: 'arraybuffer',
			timeout: this.#remaining(deadline, this.#downloadTimeout),
			maxContentLength: 1024 * 1024 * 1024,
			maxBodyLength: 1024 * 1024 * 1024,
			headers: {
				'user-agent': this.#userAgent,
				accept: '*/*',
			},
		});

		this.#remaining(deadline);

		const contentType = response.headers['content-type'] || '';

		if (/text\/html|application\/json/i.test(contentType)) {
			throw new Error('SaveTube returned an invalid media response');
		}

		const contentLength = response.headers['content-length'];

		if (contentLength && Number(contentLength) < 1000) {
			throw new Error('Downloaded MP4 is too small and may be corrupted');
		}

		const buffer = Buffer.from(response.data);

		if (!buffer.length) {
			throw new Error('Downloaded MP4 file is empty');
		}

		return buffer;
	}

	#formatDuration(seconds) {
		const value = Math.max(0, Math.round(Number(seconds) || 0));

		const hours = Math.floor(value / 3600);
		const minutes = Math.floor(value / 60) % 60;
		const secs = value % 60;

		const pad = number => String(number).padStart(2, '0');

		return hours ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`;
	}

	#filename(title, extension = 'mp4') {
		let name = String(title || 'youtube-video')
			.replace(/[\\/:*?"<>|\u0000-\u001F]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();

		if (!name) {
			name = 'youtube-video';
		}

		const suffix = `.${String(extension).replace(/^\./, '')}`;

		while (Buffer.byteLength(name + suffix, 'utf8') > 200) {
			name = Array.from(name).slice(0, -1).join('');
		}

		return `${name}${suffix}`;
	}

	async #parse(url, deadline) {
		const targetUrl = this.#nUrl(url);
		const videoId = this.#getVideoId(targetUrl);

		this.#remaining(deadline);

		const key = await this.#fetchKey(deadline);

		this.#remaining(deadline);

		const info = await this.#getInfo(targetUrl, key, deadline);

		return {
			targetUrl,
			videoId,
			info,
		};
	}

	async #downloadQuality(info, targetQuality, deadline) {
		const format = await this.#resolveFormat(info, targetQuality, deadline);

		const response = await this.#fetchBuffer(format.downloadUrl, deadline);

		this.#remaining(deadline);

		if (typeof YouFetch.checkMp4 === 'function' && !(await YouFetch.checkMp4(response))) {
			throw new Error(`SaveTube returned an invalid or corrupted ${targetQuality}p MP4 file`);
		}

		this.#remaining(deadline);

		return {
			format,
			response,
			quality: targetQuality,
		};
	}

	async #video(url, requestedQuality, deadline) {
		try {
			const videoId = YouFetch.extractVideoId(url);

			if (!videoId) {
				throw new Error('Invalid YouTube URL');
			}

			const extracted = await this.#parse(url, deadline);

			const qualities = this.#qualityFallbacks(requestedQuality);

			let lastError = null;

			for (let index = 0; index < qualities.length; index++) {
				const targetQuality = qualities[index];

				this.#remaining(deadline);

				try {
					const result = await this.#downloadQuality(extracted.info, targetQuality, deadline);

					const info = extracted.info;
					const format = result.format;
					const response = result.response;

					const title = info.title || 'YouTube video';

					const thumbnail = info.thumbnail || `https://i.ytimg.com/vi/${extracted.videoId}/mqdefault.jpg`;

					const duration = info.durationLabel || this.#formatDuration(info.duration);

					const resolution = format.width && format.height ? `${format.width}x${format.height}` : null;

					return {
						creator: this.#creator,
						status: true,
						title,
						thumbnail,
						duration,
						channel: info.channel || '',

						data: {
							filename: this.#filename(title, 'mp4'),
							extension: 'mp4',
							quality: `${targetQuality}p`,
							requestedQuality: `${requestedQuality}p`,
							...(resolution ? { resolution } : {}),
							size: YouFetch.toSize(response.length),
							bytes: response.length,
							response,
						},
					};
				} catch (error) {
					if (Date.now() >= deadline) {
						throw this.#timeoutError();
					}

					lastError = error;

					const nextQuality = qualities[index + 1];

					if (nextQuality) {
						this.#remaining(deadline);
					}
				}
			}

			throw lastError || new Error('Unable to retrieve a valid YouTube video');
		} catch (error) {
			return {
				creator: this.#creator,
				status: false,
				msg: error instanceof Error ? error.message : String(error),
				stack: error instanceof Error ? error.stack : undefined,
			};
		}
	}

	async video(url, quality = 360) {
		const targetQuality = Number.parseInt(String(quality).replace(/p$/i, ''), 10);

		if (![360, 720].includes(targetQuality)) {
			return {
				creator: this.#creator,
				status: false,
				msg: `Unsupported quality: ${quality}. Valid qualities: 360, 720`,
			};
		}

		const timeout = targetQuality === 720 ? this.#timeout720 : this.#timeout360;

		const deadline = Date.now() + timeout;

		return this.#video(url, targetQuality, deadline);
	}

	async audio(url) {
		const deadline = Date.now() + this.#timeout360;

		try {
			const json = await this.#video(url, 360, deadline);

			if (!json.status) {
				throw new Error(`Something went wrong getting the video metadata: ${json.msg}`);
			}

			this.#remaining(deadline);

			const audio = await this.#withTimeout(() => YouFetch.toAudio(json.data.response), deadline);

			if (!audio || !audio.response) {
				throw new Error('SaveTube audio conversion failed');
			}

			const extension =
				String(audio.ext || 'mp3')
					.replace(/^\./, '')
					.toLowerCase()
					.replace(/[^a-z0-9]/g, '') || 'mp3';

			const response = Buffer.isBuffer(audio.response) ? audio.response : Buffer.from(audio.response);

			if (!response.length) {
				throw new Error('SaveTube returned an empty audio file');
			}

			this.#remaining(deadline);

			return {
				creator: this.#creator,
				status: true,
				title: json.title,
				thumbnail: json.thumbnail,
				duration: json.duration,
				channel: json.channel,

				data: {
					filename: this.#filename(json.title, extension),
					extension,
					quality: '128kbps',
					size: YouFetch.toSize(audio.size || response.length),
					bytes: response.length,
					response,
				},
			};
		} catch (error) {
			return {
				creator: this.#creator,
				status: false,
				msg: error instanceof Error ? error.message : String(error),
				stack: error instanceof Error ? error.stack : undefined,
			};
		}
	}
}
