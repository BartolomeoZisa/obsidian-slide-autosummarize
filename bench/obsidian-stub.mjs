// The few Obsidian APIs the search code uses, for running it in Node.
export const requestUrl = async ({ url, method, headers, body }) => {
	const res = await fetch(url, { method, headers, body });
	const text = await res.text();
	return {
		status: res.status,
		headers: Object.fromEntries(res.headers),
		text,
		get json() {
			return JSON.parse(text);
		},
	};
};
