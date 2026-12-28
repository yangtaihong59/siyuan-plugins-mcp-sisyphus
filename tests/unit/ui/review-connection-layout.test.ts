import { describe, expect, it } from 'vitest';
import { cardMargins, compareQuoteEndpoints, connectorPaths, leaderTracks } from '@/ui/review/connection-layout';

describe('review connector order and tracks', () => {
    it('starts on the actual underline and keeps the same bend for indented and same-line quotes', () => {
        const paths = connectorPaths([
            {source: {x: 380, y: 80}, textEdge: 500, dest: {x: 575, y: 55}},
            {source: {x: 130, y: 80}, textEdge: 450, dest: {x: 585, y: 150}},
        ], true);
        expect(paths).toEqual([
            'M 380 80 V 80 H 505 C 540 80 540 55 575 55 H 575',
            'M 130 80 V 82 H 505 C 540 82 540 150 575 150 H 585',
        ]);
        expect(connectorPaths([{source: {x: 330, y: 85}, textEdge: 185, dest: {x: 120, y: 140}}], false))
            .toEqual(['M 330 85 V 85 H 180 C 150 85 150 140 120 140 H 120']);
        expect(connectorPaths([], true)).toEqual([]);
    });

    it('aligns sparse cards with quotes, reserving space for every card below', () => {
        const cards = [{top: 40, height: 100}, {top: 210, height: 80}];
        expect(cardMargins(cards, 300, 10)).toEqual([40, 60]);
        expect(cardMargins(cards, 250, 10)).toEqual([40, 20]);
        expect(cardMargins(cards, 180, 10)).toEqual([0, 0]);
        expect(cardMargins([{top: -30, height: 100}, {top: 20, height: 100}], 320, 10)).toEqual([0,0]);
    });

    it('puts the composer at its quote even when the lower paragraph was selected last', () => {
        const composer = {x: 656, y: 339}, saved = {x: 820, y: 263};
        expect([composer, saved].sort((a,b) => compareQuoteEndpoints(a,b,true))).toEqual([saved, composer]);
    });
    it.each([true,false])('fans out same-line quotes nearest dock first (dock on right = %s)', right => {
        const anchors = [{x: 4, y: 50}, {x: 70, y: 50}, {x: 95, y: 50}, {x: 35, y: 53}];
        const sorted = anchors.sort((a,b) => compareQuoteEndpoints(a,b,right));
        expect(sorted.map(p=>p.x)).toEqual(right ? [95,70,4,35] : [4,70,95,35]);
        const tracks = leaderTracks(sorted);
        for (let i=1; i<tracks.length; i++) expect(tracks[i]).toBeGreaterThan(tracks[i-1]);
        expect(tracks[0]).toBe(50);
        expect(tracks[3]).toBe(53);
    });
});
