// Alpha Channel Overlay Worker
// Rewrites alpha channel from source image onto destination image

function replaceAlpha(src, dest) {
  if (src.length !== dest.length) {
    throw Error("Array size length should be equal");
  }
  for (let i = 3; i < src.length; i += 4) {
    dest[i] = src[i];
  }
  return dest;
}

onmessage = (e) => {
  try {
    const result = replaceAlpha(e.data.srcData, e.data.destData);
    postMessage(
      { data: result, width: e.data.width, height: e.data.height },
      [result.buffer]
    );
  } catch (err) {
    postMessage({ error: err.message });
  }
};
