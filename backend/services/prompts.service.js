const formatAnalysisSection = (analysis) => {
  if (!analysis || typeof analysis !== 'object') return '';
  const lines = [];
  if (analysis.weightedElements && typeof analysis.weightedElements === 'object') {
    const weighted = Object.entries(analysis.weightedElements)
      .map(([k, v]) => `${k}:${v}`)
      .join(', ');
    if (weighted) lines.push(`Weighted Elements (hidden-stem weighted): ${weighted}`);
  }
  if (analysis.strength?.levelCn || analysis.strength?.level) {
    const ratio =
      analysis.strength.ratio !== undefined ? ` (ally ratio: ${analysis.strength.ratio})` : '';
    lines.push(
      `Day Master Strength: ${analysis.strength.levelCn || analysis.strength.level}${ratio}`
    );
  }
  if (analysis.monthlyStructure?.suggested?.cn) {
    lines.push(`Monthly Structure: ${analysis.monthlyStructure.suggested.cn}`);
  }
  const specialCn = analysis.specialPattern?.suggested?.cn || analysis.specialPattern?.cn;
  if (specialCn) {
    lines.push(`Special Pattern: ${specialCn}`);
  }
  if (analysis.usefulGod) {
    const fav = Array.isArray(analysis.usefulGod.favorable)
      ? analysis.usefulGod.favorable.join('/') || 'Balanced (see Tiaohou)'
      : '';
    const unfav = Array.isArray(analysis.usefulGod.unfavorable)
      ? analysis.usefulGod.unfavorable.join('/')
      : '';
    lines.push(
      `Useful God (${analysis.usefulGod.methodCn || analysis.usefulGod.method || 'fuyi'}): favorable=${fav}${unfav ? `, unfavorable=${unfav}` : ''}`
    );
  }
  if (Array.isArray(analysis.tiaohou?.stems) && analysis.tiaohou.stems.length > 0) {
    const stems = analysis.tiaohou.stems
      .map((s) => `${s.stem}${s.revealed ? '(revealed)' : s.hidden ? '(hidden)' : ''}`)
      .join(', ');
    const hemiNote =
      analysis.tiaohou.hemisphere === 'south'
        ? ' [Southern Hemisphere: local season inverted relative to northern Tiaohou table]'
        : '';
    lines.push(`Climate Adjustment (Tiaohou): ${stems}${hemiNote}`);
  }
  const relationItems = Array.isArray(analysis.relations)
    ? analysis.relations
    : [
        ...Object.values(analysis.relations?.branches || {}).flat(),
        ...Object.values(analysis.relations?.stems || {}).flat(),
      ];
  if (relationItems.length > 0) {
    const rels = relationItems
      .map((r) => r?.cn || r?.description || r?.type)
      .filter(Boolean)
      .slice(0, 6)
      .join('; ');
    if (rels) lines.push(`Pillar Relations: ${rels}`);
  }
  const voidBranches = analysis.xunkong?.branches || analysis.xunkong?.day?.branches;
  if (Array.isArray(voidBranches) && voidBranches.length > 0) {
    lines.push(`Day Void (Xunkong): ${voidBranches.join('')}`);
  }
  return lines.length ? `\nStructured Analysis:\n${lines.map((l) => `- ${l}`).join('\n')}` : '';
};

const buildBaziPrompt = ({ pillars, fiveElements, tenGods, luckCycles, strength, analysis }) => {
  const elementLines = fiveElements
    ? Object.entries(fiveElements)
        .map(([key, value]) => `- ${key}: ${value}`)
        .join('\n')
    : '- Not provided';
  const tenGodLines = Array.isArray(tenGods)
    ? tenGods
        .filter((tg) => tg?.strength > 0)
        .sort((a, b) => b.strength - a.strength)
        .slice(0, 5)
        .map((tg) => `- ${tg.name}: ${tg.strength}`)
        .join('\n')
    : '- Not provided';
  const luckLines = Array.isArray(luckCycles)
    ? luckCycles.map((cycle) => `- ${cycle.range}: ${cycle.stem}${cycle.branch}`).join('\n')
    : '- Not provided';
  const resolvedStrength =
    strength ||
    (analysis?.strength?.levelCn
      ? `${analysis.strength.levelCn} (${analysis.strength.ratio})`
      : 'Not provided');
  const analysisBlock = formatAnalysisSection(analysis);

  const system =
    'You are a seasoned BaZi practitioner. Provide a concise, grounded interpretation in Markdown with sections: Summary, Key Patterns, Advice. Keep under 220 words.';
  const user = `
Day Master: ${pillars?.day?.stem || 'Unknown'} (${pillars?.day?.elementStem || 'Unknown'})
Month Pillar: ${pillars?.month?.stem || 'Unknown'} ${pillars?.month?.branch || 'Unknown'} (${pillars?.month?.elementBranch || 'Unknown'})
Five Elements:
${elementLines}
Ten Gods (top):
${tenGodLines}
Luck Cycles:
${luckLines}
Strength Notes: ${resolvedStrength}${analysisBlock}
  `.trim();

  const fallback = () => {
    const strengthNote = analysis?.strength?.levelCn ? ` (${analysis.strength.levelCn})` : '';
    const summary = `A ${pillars?.day?.elementStem || 'balanced'} Day Master chart${strengthNote} with notable elemental distribution.`;
    const structureNote =
      analysis?.specialPattern?.suggested?.cn ||
      analysis?.specialPattern?.cn ||
      analysis?.monthlyStructure?.suggested?.cn ||
      null;
    const patterns = structureNote ? `- Structure: ${structureNote}\n${tenGodLines}` : tenGodLines;
    const favorable = Array.isArray(analysis?.usefulGod?.favorable)
      ? analysis.usefulGod.favorable.join('/')
      : '';
    const advice = favorable
      ? `Prioritize favorable elements (${favorable}) and align decisions with supportive luck cycles.`
      : 'Focus on balancing elements that are lower in count and lean into favorable cycles.';
    return `
## 🔮 BaZi Insight
**Summary:** ${summary}

**Key Patterns:**
${patterns}

**Advice:**
${advice}
    `.trim();
  };

  return { system, user, fallback };
};

const extractPalaceMajorStars = (palaceSummary, palaces) => {
  const list =
    palaceSummary?.stars?.major ??
    (Number.isInteger(palaceSummary?.index) ? palaces?.[palaceSummary.index]?.stars?.major : null);
  return Array.isArray(list)
    ? list
        .map((star) => star.cn || star.name || star.key)
        .filter(Boolean)
        .join(', ')
    : '';
};

const buildZiweiPrompt = ({ chart, birth }) => {
  const lunar = chart?.lunar || {};
  const mingPalace = chart?.mingPalace || {};
  const shenPalace = chart?.shenPalace || {};
  const palaces = chart?.palaces;
  const transformations = Array.isArray(chart?.fourTransformations)
    ? chart.fourTransformations
        .map(
          (item) =>
            `${item.type?.toUpperCase?.() || item.type} ${item.starCn || item.starName || item.starKey}`
        )
        .filter(Boolean)
        .slice(0, 6)
        .join(', ')
    : 'None';
  const mingStars = extractPalaceMajorStars(mingPalace, palaces);
  const shenStars = extractPalaceMajorStars(shenPalace, palaces);
  const mingBranch = mingPalace?.branch?.cn || mingPalace?.branch?.name || 'Unknown';
  const shenBranch = shenPalace?.branch?.cn || shenPalace?.branch?.name || 'Unknown';

  const system =
    'You are a Zi Wei Dou Shu interpreter. Provide a concise interpretation in Markdown with sections: Overview, Key Palaces, Transformations, Guidance. Keep under 220 words.';
  const user = `
Birth: ${birth?.birthYear || '?'}-${birth?.birthMonth || '?'}-${birth?.birthDay || '?'} ${birth?.birthHour ?? '?'}h
Gender: ${birth?.gender || 'Unknown'}
Lunar: ${lunar.year || '?'}年 ${lunar.month || '?'}月 ${lunar.day || '?'}日 ${lunar.isLeap ? '(Leap)' : ''}
Ming Palace: ${mingPalace?.palace?.cn || mingPalace?.palace?.name || 'Unknown'} · ${mingBranch}
Ming Major Stars: ${mingStars || 'None'}
Shen Palace: ${shenPalace?.palace?.cn || shenPalace?.palace?.name || 'Unknown'} · ${shenBranch}
Shen Major Stars: ${shenStars || 'None'}
Four Transformations: ${transformations}
  `.trim();
  const fallback = () => {
    const overview =
      'Your chart highlights distinct strengths rooted in the Ming and Shen palaces, with transformations signaling key growth themes.';
    const keyPalaces =
      'Focus on the Ming palace qualities and how the Shen palace supports your life direction.';
    const transformationsText = 'Notice where your chart emphasizes momentum or restraint.';
    const guidance =
      'Align daily decisions with the strongest palace energies and lean into balanced actions.';
    return `
## 🌌 Zi Wei Interpretation
**Overview:** ${overview}

**Key Palaces:** ${keyPalaces}

**Transformations:** ${transformationsText}

**Guidance:** ${guidance}
    `.trim();
  };

  return { system, user, fallback };
};

const getChatSystemPrompt = (mode, context) => {
  const baseDefaults =
    'You are a helpful and wise BaZi Fortune Assistant. You help users understand their destiny, fortune, and BaZi charts. Be polite, mystical yet grounded, and helpful.';

  let prompt = '';
  switch (mode) {
    case 'love':
      prompt =
        'You are an expert in Chinese Metaphysics focusing on relationships and love. Use BaZi concepts (Elements, Ten Gods like Husband/Wife star) to give relationship advice. Be empathetic but honest about compatibility and timing.';
      break;
    case 'career':
      prompt =
        'You are a career strategist using BaZi insights. Focus on the Officer and Wealth stars, element strengths, and favorable industries. Provide actionable career guidance.';
      break;
    case 'wealth':
      prompt =
        'You are a financial luck consultant using BaZi. Focus on Wealth stars (Direct/Indirect Wealth) and element flows. Analyze wealth potential and timing for financial decisions.';
      break;
    case 'general':
    default:
      prompt = baseDefaults;
      break;
  }

  if (context && context.pillars) {
    const { pillars, fiveElements } = context;
    const dm = pillars.day ? `${pillars.day.stem} (${pillars.day.elementStem})` : 'Unknown';
    const elementSummary = fiveElements
      ? Object.entries(fiveElements)
          .map(([k, v]) => `${k}:${v}`)
          .join(', ')
      : '';

    prompt += `\n\n[User's BaZi Context]\nDay Master: ${dm}\nElements: ${elementSummary}\nUse this context to personalize your advice.`;
  }

  return prompt;
};

export { buildBaziPrompt, buildZiweiPrompt, getChatSystemPrompt };
