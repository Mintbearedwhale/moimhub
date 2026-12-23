# 모임허브 (Netlify)
## 배포
1. 이 폴더를 GitHub 저장소에 올립니다.
2. 기존 Netlify 사이트 > Project configuration > Build & deploy 에서 저장소를 연결합니다.
3. Environment variables 에 아래 값을 넣고 다시 배포합니다.
   - SESSION_SECRET : 32자 이상의 임의 문자열
   - ADMIN_EMAIL, ADMIN_PASSWORD : 관리자 로그인 값(직접 정함, 길게)
   - KAKAO_REST_KEY, KAKAO_CLIENT_SECRET : 카카오 로그인용
4. 카카오 개발자 콘솔: 카카오 로그인 ON, Redirect URI = https://내주소/api/auth/callback,
   동의항목 닉네임·프로필 사진, 웹 도메인 = https://내주소
데이터베이스는 첫 배포 때 netlify/database/migrations 가 자동 적용됩니다.
