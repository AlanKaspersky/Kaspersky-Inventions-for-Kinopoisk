export interface RatingPair {
    personal: number;
    audience: number;
}

function pearson(left: readonly number[], right: readonly number[]): number | null {
    const leftMean = left.reduce((sum, value) => sum + value, 0) / left.length;
    const rightMean = right.reduce((sum, value) => sum + value, 0) / right.length;
    let covariance = 0;
    let leftVariance = 0;
    let rightVariance = 0;
    for (const [index, value] of left.entries()) {
        const x = value - leftMean;
        const y = (right[index] ?? rightMean) - rightMean;
        covariance += x * y;
        leftVariance += x * x;
        rightVariance += y * y;
    }
    const scale = Math.sqrt(leftVariance * rightVariance);
    return scale ? Math.max(-1, Math.min(1, covariance / scale)) : null;
}

function averageRanks(values: readonly number[]): number[] {
    const sorted = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
    const ranks: number[] = [];
    for (let first = 0; first < sorted.length;) {
        let end = first + 1;
        while (end < sorted.length && sorted[end]?.value === sorted[first]?.value) end++;
        const rank = (first + 1 + end) / 2;
        for (let offset = first; offset < end; offset++) {
            const item = sorted[offset];
            if (item) ranks[item.index] = rank;
        }
        first = end;
    }
    return ranks;
}

export function ratingCorrelations(pairs: readonly RatingPair[]): { pearson: number | null; spearman: number | null } {
    if (pairs.length < 3) return { pearson: null, spearman: null };
    const left = pairs.map(({ personal }) => personal);
    const right = pairs.map(({ audience }) => audience);
    if (left.every((value) => value === left[0]) || right.every((value) => value === right[0])) {
        return { pearson: null, spearman: null };
    }
    return { pearson: pearson(left, right), spearman: pearson(averageRanks(left), averageRanks(right)) };
}
