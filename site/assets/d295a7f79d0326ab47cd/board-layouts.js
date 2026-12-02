/** Text regions copied from the reference HTML; percentages of the original board image.
 *  黒板に入る文字は中央にそろえる。工事名・路線名・施工者（受注者）だけは見本どおりの位置に置く。 */
const box = (x, y, w, h, font, align = 'left', wrap = false) => Object.freeze({ x, y, w, h, font, align, wrap });
// 工事名・路線名は、印字の「工事名」（画像の5.37〜14.38%）「路線名」（19.29〜28.42%）と文字の上端・下端をそろえる。
const inked = (region, top, bottom) => Object.freeze({ ...region, ink: Object.freeze([top, bottom]) });
const JOB = inked(box(21.0, 1.9, 76.8, 14.7, 7.5), 5.37, 14.38);
const ROUTE = inked(box(21.0, 17.1, 76.8, 12.0, 7.5), 19.29, 28.42);
export const BOARD_OVERLAYS = Object.freeze({
  'sample-2111': Object.freeze({
    fields: Object.freeze({ job: JOB, route: ROUTE }),
    stack: Object.freeze({ keys: Object.freeze(['note', 'point']), ...box(3.0, 29.8, 94.0, 68.2, 7.2, 'center', true) })
  }),
  'sample-2112': Object.freeze({
    fields: Object.freeze({
      job: JOB,
      workType: box(20.3, 17.7, 30.4, 13.0, 6.4, 'center'),
      date: box(20.3, 30.8, 30.4, 13.0, 6.0, 'center'),
      location: box(20.3, 44.1, 30.4, 13.0, 6.4, 'center'),
      designSize: box(20.3, 57.3, 30.4, 13.0, 6.4, 'center'),
      actualSize: box(20.3, 70.6, 30.4, 13.0, 6.4, 'center'),
      attendee: box(20.3, 83.9, 30.4, 13.0, 6.4, 'center'),
      remarks: box(51.7, 28.5, 46.0, 68.0, 5.8, 'center', true)
    })
  }),
  'sample-2113': Object.freeze({
    fields: Object.freeze({
      job: JOB,
      location: box(20.4, 17.1, 77.4, 11.4, 7.5, 'center'),
      date: box(3.0, 73.1, 94.0, 14.2, 7.2, 'center'),
      // 会社名は印字の「施工者」と文字の上端・下端（画像の89.04〜97.26%）をそろえる。
      contractor: Object.freeze({ ...box(21.0, 88.9, 76.4, 9.6, 6.2), ink: Object.freeze([89.04, 97.26]) })
    }),
    // 作業内容の下に記録対象名（路線・点名と同じ並び）。文字の高さはそのままで、長い行は横幅だけ縮める。
    stack: Object.freeze({ keys: Object.freeze(['note', 'point']), ...box(3.0, 30.0, 94.0, 42.0, 7.2, 'center', true), condensed: true })
  }),
  'sample-2114': Object.freeze({
    fields: Object.freeze({ job: JOB }),
    stack: Object.freeze({ keys: Object.freeze(['note', 'point']), ...box(3.0, 17.0, 94.0, 81.0, 7.2, 'center', true) })
  }),
  'sample-2115': Object.freeze({
    fields: Object.freeze({ job: JOB, route: ROUTE,
      // 会社名は印字の「受注者」の左に、文字の上端・下端（画像の88.13〜97.03%）をそろえて置く。
      contractor: Object.freeze({ ...box(3.0, 85.0, 70.8, 12.5, 6.6, 'right'), ink: Object.freeze([88.13, 97.03]) }) }),
    stack: Object.freeze({ keys: Object.freeze(['note', 'point']), ...box(3.0, 30.0, 94.0, 51.0, 7.2, 'center', true), condensed: true })
  })
});

