/**
 * Mail providers where everybody can have an address. For every other domain only a few new accounts
 * a day are allowed. Services that hand out many addresses to one person (duck.com, relay addresses)
 * are left out on purpose.
 */
export const BIG_MAIL: ReadonlySet<string> = new Set(
  `gmail.com outlook.com outlook.de outlook.fr outlook.es outlook.it outlook.in outlook.com.br outlook.jp hotmail.com hotmail.co.uk hotmail.de hotmail.fr hotmail.es hotmail.it hotmail.be hotmail.nl hotmail.com.br hotmail.com.ar
live.com live.co.uk live.de live.fr live.it live.nl live.be live.se live.dk live.no live.ca live.com.au live.com.mx msn.com passport.com
yahoo.com yahoo.co.uk yahoo.de yahoo.fr yahoo.es yahoo.it yahoo.in yahoo.co.in yahoo.ca yahoo.co.jp yahoo.com.au yahoo.com.br yahoo.com.mx yahoo.com.ar yahoo.com.sg yahoo.com.hk yahoo.com.tw yahoo.com.ph yahoo.com.vn yahoo.co.id yahoo.pl yahoo.ro yahoo.gr yahoo.ie yahoo.se yahoo.no yahoo.dk ymail.com rocketmail.com aol.com aol.de aol.co.uk
icloud.com me.com mac.com proton.me protonmail.com pm.me tutanota.com tuta.com tuta.io fastmail.com fastmail.fm zoho.com zohomail.com zohomail.in zohomail.eu hey.com mail.com email.com gmx.com gmx.net gmx.de gmx.at gmx.ch gmx.us gmx.fr web.de t-online.de freenet.de arcor.de posteo.de mailbox.org
orange.fr wanadoo.fr free.fr sfr.fr laposte.net neuf.fr bbox.fr libero.it virgilio.it alice.it tin.it tiscali.it aruba.it poste.it telefonica.net terra.es
btinternet.com sky.com virginmedia.com ntlworld.com talktalk.net blueyonder.co.uk ziggo.nl kpnmail.nl planet.nl xs4all.nl home.nl hetnet.nl telenet.be skynet.be proximus.be bluewin.ch sunrise.ch hispeed.ch chello.at aon.at a1.net
telia.com comhem.se bredband.net online.no tdcadsl.dk mail.dk elisanet.fi wp.pl o2.pl onet.pl op.pl interia.pl gazeta.pl seznam.cz email.cz centrum.cz azet.sk citromail.hu freemail.hu abv.bg mail.bg ukr.net i.ua mail.ru inbox.ru list.ru bk.ru yandex.ru yandex.com ya.ru rambler.ru
comcast.net verizon.net att.net sbcglobal.net bellsouth.net cox.net charter.net earthlink.net optonline.net frontier.com shaw.ca rogers.com sympatico.ca bell.net telus.net videotron.ca bigpond.com optusnet.com.au xtra.co.nz
uol.com.br bol.com.br terra.com.br ig.com.br globo.com prodigy.net.mx rediffmail.com qq.com foxmail.com 163.com 126.com sina.com sohu.com yeah.net aliyun.com naver.com daum.net hanmail.net kakao.com nate.com docomo.ne.jp ezweb.ne.jp softbank.ne.jp`.split(/\s+/),
);
