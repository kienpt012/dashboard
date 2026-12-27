export function formatAnswer(text: string) {
  // Markdown gộp các dòng văn bản liền nhau. Giữ nguyên nhóm gạch đầu dòng.
  return text.replace(/\r\n?/g, '\n').split('\n').map(raw => {
    let line = raw.trim().replace(/^•\s+/, '- ');
    if (!line || /^[-*+]\s/.test(line)) return line;

    // Chỉ tách số trong chuỗi liệt kê, tránh tách số tiền, ngày tháng hay điều luật.
    if (/(?:^|:\s+)(?:\*\*)?0?1[.)](?:\*\*)?\s+/.test(line)) {
      let next = 1;
      line = line.replace(/(^|[ \t]+)((?:\*\*)?(\d{1,2})[.)](?:\*\*)?)(?=\s)/g,
        (match, space, marker, number) => {
          if (Number(number) !== next) return match;
          next += 1;
          return space ? '\n\n' + marker : marker;
        });
    }
    return '\n' + line.replace(/[ \t]+(?=(?:\*\*)?Bước\s+\d+\s*[:.–-])/gi, '\n\n');
  }).join('\n').trim();
}
