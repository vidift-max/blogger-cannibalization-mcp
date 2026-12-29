// Free, on-device capture preflight. This checks technical image quality only;
// it does not understand Blogger content or approve mission coverage.
export function assessCaptureQuality({ width, height, pixels, fileSize = 0 }) {
  const warnings = [];
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 800 || height < 450) {
    warnings.push('resolução baixa');
  }
  if (!pixels || pixels.length < 4 || pixels.length % 4 !== 0) {
    return { usable: false, warnings: [...warnings, 'não foi possível ler os pixels localmente'], meanLuminance: null, luminanceVariance: null, edgeEnergy: null };
  }
  let sum = 0;
  let sumSquares = 0;
  let count = 0;
  let edgeSum = 0;
  let edgeCount = 0;
  let previous = null;
  for (let i = 0; i < pixels.length; i += 4) {
    const luminance = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
    sum += luminance;
    sumSquares += luminance * luminance;
    count += 1;
    if (previous !== null) {
      edgeSum += Math.abs(luminance - previous);
      edgeCount += 1;
    }
    previous = luminance;
  }
  const meanLuminance = sum / count;
  const luminanceVariance = Math.max(0, sumSquares / count - meanLuminance * meanLuminance);
  const edgeEnergy = edgeCount ? edgeSum / edgeCount : 0;
  if (meanLuminance < 9) warnings.push('imagem muito escura');
  if (meanLuminance > 248 && luminanceVariance < 12) warnings.push('imagem quase toda branca');
  if (luminanceVariance < 5 && edgeEnergy < 1.5) warnings.push('imagem quase uniforme ou sem conteúdo visível');
  if (fileSize > 5 * 1024 * 1024) warnings.push('arquivo acima de 5 MB');
  return {
    usable: warnings.length === 0,
    warnings,
    meanLuminance: Math.round(meanLuminance * 10) / 10,
    luminanceVariance: Math.round(luminanceVariance * 10) / 10,
    edgeEnergy: Math.round(edgeEnergy * 10) / 10
  };
}
