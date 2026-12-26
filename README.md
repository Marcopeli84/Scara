# Scara

Gioco di parole multigiocatore (2-4), ognuno col proprio telefono: https://marcopeli84.github.io/Scara/

Chi crea la partita fa da server: deve tenere la pagina aperta. I messaggi, cifrati, passano da server di appoggio
pubblici (public.cloud.shiftr.io, demo.tbmq.io, broker.emqx.io e broker.hivemq.com), quindi si gioca anche da reti diverse e con i dati mobili.

Componenti di terzi: [MQTT.js](https://github.com/mqttjs/MQTT.js) (MIT), [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT),
dizionario derivato da [paroleitaliane](https://github.com/napolux/paroleitaliane) di Francesco Napoletano (MIT, vedi `LICENZE.txt`).
