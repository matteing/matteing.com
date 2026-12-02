import { getPlaiceholder } from "plaiceholder";

export async function getBlurFromRemoteSource(src: string) {
  try {
    const buffer = await fetch(src).then(async (res) =>
      Buffer.from(await res.arrayBuffer())
    );

    const {
      metadata: { height, width },
      ...plaiceholder
    } = await getPlaiceholder(buffer, { size: 10 });

    return {
      ...plaiceholder,
      img: { src, height, width },
    };
  } catch (e) {
    console.error("Error generating blur:", e);
    // Return a fallback or empty object to prevent crashing
    return {
      base64: "",
      img: { src, height: 0, width: 0 },
    };
  }
}
