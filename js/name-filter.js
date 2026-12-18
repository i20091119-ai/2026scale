/* ═══════════════════════════════════════════════════════════════
 * name-filter.js — 랭킹 닉네임 비속어 검사
 *
 * 게임(닉네임 입력·랭킹 표시)과 서버(Apps Script, docs/랭킹_서버_설정.md)가
 * 같은 목록을 쓴다. 목록을 고칠 때는 두 곳을 함께 고칠 것.
 *
 * 방식
 *  - 소문자로 바꾸고 숫자·기호·이모지를 지운 뒤 부분 일치로 검사
 *    (시8발 → 시발, 씨1발 → 씨발 로 걸림)
 *  - 초성 욕설(ㅅㅂ, ㅂㅅ …)과 영타 변형(tlqkf = 시발)도 포함
 *  - '18'은 숫자를 지우기 전에 따로 검사
 *  - 완벽한 필터는 없다: 남는 것은 시트에서 행을 지워 처리한다
 * ═══════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  var WORDS = [
    // 욕설·변형
    '시발', '씨발', '씨빨', '시빨', '씨바', '씹', '쓉', '병신', '븅신', '빙신', '등신',
    '새끼', '쌔끼', '색기', '개새', '개색', '개쌔', '존나', '졸라', '존내', '좆', '좇',
    '지랄', '미친', '미쳤', '꺼져', '닥쳐', '썅', '엠창', '느금', '니애미', '니미',
    '찐따', '장애인', '틀딱', '한남', '김치녀', '급식충',
    // 성적 표현
    '섹스', '야동', '자지', '보지', '강간', '야스',
    // 혐오 표현
    '니거', '깜둥', '쪽바리', '짱깨',
    // 초성 (화면 키보드로 자음만 입력한 경우)
    'ㅅㅂ', 'ㅆㅂ', 'ㅂㅅ', 'ㅄ', 'ㅈㄴ', 'ㅈㄹ', 'ㅁㅊ', 'ㅅㄲ', 'ㄱㅅㄲ', 'ㅆㄹㄱ', 'ㄴㄱㅁ', 'ㅈㄲ',
    'ㅗ',   // 가운뎃손가락 모양
    // 영어·영타 변형
    'fuck', 'fuk', 'shit', 'bitch', 'sex', 'porn', 'nigg', 'dick',
    'tlqkf', 'qudtls', 'whssk', 'tkdrhks', 'sibal', 'ssibal', 'shibal', 'sival'
  ];

  /* 소문자로 바꾸고 한글·자모·영문만 남긴다 */
  function normalize(name) {
    return String(name || '').toLowerCase().replace(/[^가-힣ㄱ-ㅎㅏ-ㅣa-z]/g, '');
  }

  function isBad(name) {
    var raw = String(name || '');
    if (raw.indexOf('18') >= 0) return true;          // 숫자 욕설 (십팔)
    var n = normalize(raw);
    for (var i = 0; i < WORDS.length; i++) {
      if (n.indexOf(WORDS[i]) >= 0) return true;
    }
    return false;
  }

  /* 랭킹 표시용: 걸리는 이름은 *** 로 */
  function displayName(name) {
    return isBad(name) ? '***' : String(name);
  }

  root.NameFilter = { WORDS: WORDS, normalize: normalize, isBad: isBad, displayName: displayName };
})(typeof window !== 'undefined' ? window : globalThis);
